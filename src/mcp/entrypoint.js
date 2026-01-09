/**
 * Cloudflare Worker Entry Point for GitHub MCP Server
 * 
 * This is the main entry point that handles incoming requests and routes them
 * through the MCP protocol handler.
 */

import { handleRequest } from './request-handler.js';
import { logger } from '../utils/logger.js';
import { generateCorrelationId } from '../utils/correlation-id.js';

export default {
  /**
   * Main fetch handler for Cloudflare Workers
   * @param {Request} request - Incoming request
   * @param {Object} env - Environment variables and bindings
   * @param {Object} ctx - Execution context
   * @returns {Promise<Response>}
   */
  async fetch(request, env, ctx) {
    const correlationId = generateCorrelationId();
    const startTime = Date.now();
    
    try {
      // Handle health check endpoint
      const url = new URL(request.url);
      if (url.pathname === '/health') {
        return handleHealthCheck(env);
      }

      // Parse request body
      let requestBody;
      const contentType = request.headers.get('content-type') || '';
      
      if (contentType.includes('application/json')) {
        try {
          requestBody = await request.json();
        } catch (error) {
          logger.error('Invalid JSON in request body', {
            correlationId,
            error: error.message
          });
          
          return new Response(JSON.stringify({
            jsonrpc: '2.0',
            id: null,
            error: {
              code: -32700,
              message: 'Parse error: Invalid JSON'
            }
          }), {
            status: 400,
            headers: { 'Content-Type': 'application/json' }
          });
        }
      } else {
        requestBody = null;
      }

      // Log incoming request
      logger.info('Incoming request', {
        correlationId,
        method: request.method,
        path: url.pathname,
        contentType
      });

      // Route request through MCP handler
      const response = await handleRequest(request, requestBody, env, ctx, correlationId);

      // Log request completion
      const duration = Date.now() - startTime;
      logger.info('Request completed', {
        correlationId,
        status: response.status,
        duration
      });

      return response;

    } catch (error) {
      // Log unexpected errors
      const duration = Date.now() - startTime;
      logger.error('Unhandled error in request handler', {
        correlationId,
        error: error.message,
        stack: error.stack,
        duration
      });

      // Return 500 error response
      return new Response(JSON.stringify({
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32603,
          message: 'Internal error',
          data: {
            correlationId,
            message: error.message
          }
        }
      }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' }
      });
    }
  }
};

/**
 * Handle health check endpoint
 * @param {Object} env - Environment variables
 * @returns {Response}
 */
function handleHealthCheck(env) {
  const health = {
    status: 'healthy',
    timestamp: new Date().toISOString(),
    version: env.VERSION || '1.0.0',
    environment: env.ENVIRONMENT || 'unknown'
  };

  return new Response(JSON.stringify(health), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-cache'
    }
  });
}
