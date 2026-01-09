/**
 * Schema Validator
 * 
 * Validates request payloads against JSON schemas defined in the tools manifest.
 * Uses AJV (Another JSON Schema Validator) for efficient validation.
 */

import Ajv from 'ajv';
import { logger } from '../../utils/logger.js';

// Import tools manifest
import toolsManifest from '../../config/tools-manifest.json' assert { type: 'json' };

// Initialize AJV with strict mode and all error messages
const ajv = new Ajv({
  allErrors: true,
  strict: true,
  verbose: true,
  coerceTypes: false
});

/**
 * Schema Validator Class
 */
export class SchemaValidator {
  constructor() {
    this.schemas = new Map();
    this.validators = new Map();
    this.initializeSchemas();
  }

  /**
   * Initialize schemas from tools manifest
   */
  initializeSchemas() {
    toolsManifest.tools.forEach(tool => {
      if (tool.inputSchema) {
        this.addSchema(tool.name, tool.inputSchema);
      }
    });

    logger.info('Schema validator initialized', {
      schemasLoaded: this.schemas.size
    });
  }

  /**
   * Add a schema for a specific tool
   * @param {string} toolName - Name of the tool
   * @param {Object} schema - JSON schema
   */
  addSchema(toolName, schema) {
    this.schemas.set(toolName, schema);
    
    // Compile validator
    try {
      const validate = ajv.compile(schema);
      this.validators.set(toolName, validate);
    } catch (error) {
      logger.error('Failed to compile schema', {
        toolName,
        error: error.message
      });
      throw new Error(`Invalid schema for ${toolName}: ${error.message}`);
    }
  }

  /**
   * Validate params against schema
   * @param {string} method - Tool method name
   * @param {Object} params - Parameters to validate
   * @returns {Promise<Object>} Validation result
   */
  async validate(method, params) {
    const validator = this.validators.get(method);

    if (!validator) {
      // No schema defined for this method
      logger.warn('No schema found for method', { method });
      
      return {
        valid: true,
        errors: []
      };
    }

    const isValid = validator(params);

    if (isValid) {
      logger.debug('Schema validation passed', { method });
      
      return {
        valid: true,
        errors: []
      };
    }

    // Format errors
    const errors = this.formatErrors(validator.errors);

    logger.warn('Schema validation failed', {
      method,
      errorCount: errors.length
    });

    return {
      valid: false,
      errors
    };
  }

  /**
   * Format AJV errors into user-friendly format
   * @param {Array} ajvErrors - AJV error objects
   * @returns {Array} Formatted errors
   */
  formatErrors(ajvErrors) {
    return ajvErrors.map(error => {
      const {
        instancePath,
        schemaPath,
        keyword,
        params,
        message
      } = error;

      // Format instance path for better readability
      const field = instancePath || 'root';

      // Create detailed error message
      let detailedMessage = message;

      // Add parameter-specific details
      if (keyword === 'required') {
        detailedMessage = `Required field '${params.missingProperty}' is missing`;
        return {
          field: params.missingProperty,
          message: detailedMessage,
          keyword: 'required'
        };
      }

      if (keyword === 'type') {
        detailedMessage = `Expected type '${params.type}'`;
        return {
          field,
          message: detailedMessage,
          keyword: 'type',
          expected: params.type
        };
      }

      if (keyword === 'minimum' || keyword === 'maximum') {
        const limit = keyword === 'minimum' ? 'minimum' : 'maximum';
        detailedMessage = `Value must be ${limit} ${params.limit}`;
        return {
          field,
          message: detailedMessage,
          keyword: keyword,
          limit: params.limit
        };
      }

      if (keyword === 'minLength' || keyword === 'maxLength') {
        const limit = keyword === 'minLength' ? 'minLength' : 'maxLength';
        detailedMessage = `Length must be ${limit} ${params.limit}`;
        return {
          field,
          message: detailedMessage,
          keyword: keyword,
          limit: params.limit
        };
      }

      if (keyword === 'pattern') {
        detailedMessage = `Value does not match required pattern`;
        return {
          field,
          message: detailedMessage,
          keyword: 'pattern'
        };
      }

      if (keyword === 'format') {
        detailedMessage = `Value does not match required format: ${params.format}`;
        return {
          field,
          message: detailedMessage,
          keyword: 'format',
          format: params.format
        };
      }

      if (keyword === 'enum') {
        detailedMessage = `Value must be one of: ${params.allowedValues.join(', ')}`;
        return {
          field,
          message: detailedMessage,
          keyword: 'enum',
          allowedValues: params.allowedValues
        };
      }

      // Default error format
      return {
        field,
        message: detailedMessage,
        keyword
      };
    });
  }

  /**
   * Check if a tool has a schema defined
   * @param {string} method - Tool method name
   * @returns {boolean}
   */
  hasSchema(method) {
    return this.validators.has(method);
  }

  /**
   * Get schema for a tool
   * @param {string} method - Tool method name
   * @returns {Object|null}
   */
  getSchema(method) {
    return this.schemas.get(method) || null;
  }

  /**
   * Reload schemas (useful for dynamic updates)
   */
  async reloadSchemas() {
    this.schemas.clear();
    this.validators.clear();
    this.initializeSchemas();

    logger.info('Schemas reloaded');
  }
}

// Export singleton instance
export const schemaValidator = new SchemaValidator();
