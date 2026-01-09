/**
 * MCP Request Handler
 * 
 * Orchestrates the complete request flow including:
 * - Authentication
 * - Validation
 * - Tool execution
 * - Response formatting
 */

import { logger } from '../utils/logger.js';
import { auditTrail } from '../utils/audit-trail.js';
import { tokenHandler } from './auth/token-handler.js';
import { permissionChecker } from './auth/permission-checker.js';
import { schemaValidator } from './validation/schema-validator.js';
import { securityScanner } from './validation/security-scanner.js';
import { policyEnforcer } from './validation/policy-enforcer.js';
import { dependencyChecker } from './validation/dependency-checker.js';
import { getToolExecutor } from './tools/index.js';
import { errorHandler } from '../utils/error-handler.js';
import { rateLimiter } from '../utils/rate-limiter.js';

/**
 * Main request handler
 * @param {Request} request - Incoming HTTP request
 * @param {Object} requestBody - Parsed request body
 * @param {Object} env - Environment variables
 * @param {Object} ctx - Execution context
 * @param {string} correlationId - Request correlation ID
 * @returns {Promise<Response>}
 */
export async function handleRequest(request, requestBody, env, ctx, correlationId) {
  const auditData = {
    correlationId,
    timestamp: new Date().toISOString(),
    method: request.method,
    url: request.url,
    userAgent: request.headers.get('user-agent')
  };

  try {
    // Step 1: Rate limiting check
    const clientIp = request.headers.get('cf-connecting-ip') || 'unknown';
    const rateLimitResult = await rateLimiter.check(clientIp, env.KV_RATE_LIMIT);
    
    if (!rateLimitResult.allowed) {
      logger.warn('Rate limit exceeded', {
        correlationId,
        clientIp,
        limit: rateLimitResult.limit
      });

      await auditTrail.log({
        ...auditData,
        action: 'rate_limit_exceeded',
        success: false,
        reason: 'Too many requests'
      });

      return createMCPResponse(null, {
        code: -32603,
        message: 'Rate limit exceeded',
        data: { retryAfter: rateLimitResult.retryAfter }
      });
    }

    // Step 2: Parse and validate MCP request format
    if (!requestBody) {
      throw errorHandler.createError('INVALID_REQUEST', 'Request body is required');
    }

    const { jsonrpc, id, method, params } = requestBody;

    if (jsonrpc !== '2.0') {
      throw errorHandler.createError('INVALID_REQUEST', 'Invalid JSON-RPC version');
    }

    if (!method) {
      throw errorHandler.createError('INVALID_REQUEST', 'Method is required');
    }

    auditData.method = method;
    auditData.params = sanitizeParams(params);

    // Step 3: Authentication
    logger.info('Authenticating request', { correlationId, method });
    
    const authHeader = request.headers.get('authorization');
    const authToken = await tokenHandler.validateToken(authHeader, env);

    if (!authToken.valid) {
      logger.warn('Authentication failed', {
        correlationId,
        reason: authToken.reason
      });

      await auditTrail.log({
        ...auditData,
        action: 'authentication',
        success: false,
        reason: authToken.reason
      });

      return createMCPResponse(id, {
        code: -32600,
        message: 'Authentication failed',
        data: { reason: authToken.reason }
      });
    }

    auditData.userId = authToken.userId;
    auditData.githubToken = authToken.githubToken;

    logger.info('Authentication successful', {
      correlationId,
      userId: authToken.userId
    });

    // Step 4: Schema validation
    logger.info('Validating request schema', { correlationId, method });
    
    const validationResult = await schemaValidator.validate(method, params);
    
    if (!validationResult.valid) {
      logger.warn('Schema validation failed', {
        correlationId,
        errors: validationResult.errors
      });

      await auditTrail.log({
        ...auditData,
        action: 'schema_validation',
        success: false,
        errors: validationResult.errors
      });

      return createMCPResponse(id, {
        code: -32602,
        message: 'Invalid params',
        data: validationResult.errors
      });
    }

    // Step 5: Security scanning (for write operations)
    if (params && (params.content || params.files)) {
      logger.info('Running security scan', { correlationId, method });
      
      const securityResult = await securityScanner.scan(params);
      
      if (!securityResult.safe) {
        logger.warn('Security scan detected issues', {
          correlationId,
          issues: securityResult.issues
        });

        await auditTrail.log({
          ...auditData,
          action: 'security_scan',
          success: false,
          issues: securityResult.issues
        });

        return createMCPResponse(id, {
          code: -32603,
          message: 'Security validation failed',
          data: {
            code: 'SECURITY_VIOLATION',
            issues: securityResult.issues
          }
        });
      }
    }

    // Step 6: Permission checking
    logger.info('Checking permissions', { correlationId, method });
    
    const permissionResult = await permissionChecker.checkPermissions(
      method,
      params,
      authToken.githubToken
    );

    if (!permissionResult.allowed) {
      logger.warn('Permission denied', {
        correlationId,
        reason: permissionResult.reason
      });

      await auditTrail.log({
        ...auditData,
        action: 'permission_check',
        success: false,
        reason: permissionResult.reason
      });

      return createMCPResponse(id, {
        code: -32603,
        message: 'Permission denied',
        data: { reason: permissionResult.reason }
      });
    }

    // Step 7: Policy enforcement
    logger.info('Enforcing policies', { correlationId, method });
    
    const policyResult = await policyEnforcer.check(method, params, authToken.userId);
    
    if (!policyResult.allowed) {
      logger.warn('Policy violation', {
        correlationId,
        violation: policyResult.violation
      });

      await auditTrail.log({
        ...auditData,
        action: 'policy_enforcement',
        success: false,
        violation: policyResult.violation
      });

      return createMCPResponse(id, {
        code: -32603,
        message: 'Policy violation',
        data: { violation: policyResult.violation }
      });
    }

    // Step 8: Dependency checking (if applicable)
    if (env.ENABLE_DEPENDENCY_CHECK === 'true' && shouldCheckDependencies(method, params)) {
      logger.info('Checking dependencies', { correlationId });
      
      const dependencyResult = await dependencyChecker.check(params);
      
      if (dependencyResult.vulnerabilities && dependencyResult.vulnerabilities.length > 0) {
        logger.warn('Dependency vulnerabilities found', {
          correlationId,
          count: dependencyResult.vulnerabilities.length
        });

        await auditTrail.log({
          ...auditData,
          action: 'dependency_check',
          success: false,
          vulnerabilities: dependencyResult.vulnerabilities
        });

        return createMCPResponse(id, {
          code: -32603,
          message: 'Dependency vulnerabilities detected',
          data: {
            code: 'VULNERABILITY_DETECTED',
            vulnerabilities: dependencyResult.vulnerabilities
          }
        });
      }
    }

    // Step 9: Execute tool
    logger.info('Executing tool', { correlationId, method, params });
    
    const toolExecutor = getToolExecutor(method);
    
    if (!toolExecutor) {
      throw errorHandler.createError('METHOD_NOT_FOUND', `Method not found: ${method}`);
    }

    const result = await toolExecutor.execute(params, env, ctx, correlationId);

    // Step 10: Audit logging
    await auditTrail.log({
      ...auditData,
      action: 'tool_execution',
      success: true,
      result: sanitizeResult(result)
    });

    logger.info('Tool execution successful', {
      correlationId,
      method
    });

    // Return success response
    return createMCPResponse(id, null, result);

  } catch (error) {
    // Handle known errors
    if (error.code) {
      logger.warn('Handled error', {
        correlationId,
        code: error.code,
        message: error.message
      });

      await auditTrail.log({
        ...auditData,
        action: 'error',
        success: false,
        error: {
          code: error.code,
          message: error.message
        }
      });

      return createMCPResponse(requestBody?.id || null, {
        code: getMCPErrorCode(error.code),
        message: error.message,
        data: error.data
      });
    }

    // Handle unexpected errors
    logger.error('Unexpected error', {
      correlationId,
      error: error.message,
      stack: error.stack
    });

    await auditTrail.log({
      ...auditData,
      action: 'error',
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: error.message
      }
    });

    return createMCPResponse(requestBody?.id || null, {
      code: -32603,
      message: 'Internal error',
      data: { correlationId }
    });
  }
}

/**
 * Create MCP response
 * @param {*} id - Request ID
 * @param {Object|null} error - Error object if any
 * @param {Object|null} result - Result if no error
 * @returns {Response}
 */
function createMCPResponse(id, error, result) {
  const responseBody = {
    jsonrpc: '2.0',
    id: id
  };

  if (error) {
    responseBody.error = error;
  } else {
    responseBody.result = result;
  }

  return new Response(JSON.stringify(responseBody), {
    headers: {
      'Content-Type': 'application/json'
    }
  });
}

/**
 * Map error codes to MCP error codes
 * @param {string} code - Internal error code
 * @returns {number} MCP error code
 */
function getMCPErrorCode(code) {
  const errorMap = {
    'INVALID_REQUEST': -32600,
    'METHOD_NOT_FOUND': -32601,
    'INVALID_PARAMS': -32602,
    'AUTHENTICATION_FAILED': -32600,
    'PERMISSION_DENIED': -32603,
    'SECURITY_VIOLATION': -32603,
    'POLICY_VIOLATION': -32603,
    'VALIDATION_ERROR': -32602,
    'RATE_LIMIT_EXCEEDED': -32603
  };

  return errorMap[code] || -32603;
}

/**
 * Sanitize params for audit logging
 * @param {Object} params - Original params
 * @returns {Object} Sanitized params
 */
function sanitizeParams(params) {
  if (!params) return null;
  
  const sanitized = { ...params };
  
  // Remove sensitive data
  if (sanitized.token) sanitized.token = '[REDACTED]';
  if (sanitized.password) sanitized.password = '[REDACTED]';
  if (sanitized.apiKey) sanitized.apiKey = '[REDACTED]';
  
  return sanitized;
}

/**
 * Sanitize result for audit logging
 * @param {Object} result - Original result
 * @returns {Object} Sanitized result
 */
function sanitizeResult(result) {
  if (!result) return null;
  
  // Limit result size for audit logging
  const resultStr = JSON.stringify(result);
  if (resultStr.length > 10000) {
    return { _truncated: true, size: resultStr.length };
  }
  
  return result;
}

/**
 * Determine if dependency checking should be performed
 * @param {string} method - Tool method name
 * @param {Object} params - Tool parameters
 * @returns {boolean}
 */
function shouldCheckDependencies(method, params) {
  // Check for package.json or dependency files
  const dependencyPatterns = ['package.json', 'requirements.txt', 'pom.xml', 'build.gradle'];
  
  if (params.files && Array.isArray(params.files)) {
    return params.files.some(file => 
      dependencyPatterns.some(pattern => file.path.includes(pattern))
    );
  }
  
  if (params.path) {
    return dependencyPatterns.some(pattern => params.path.includes(pattern));
  }
  
  return false;
}
