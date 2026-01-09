/**
 * Correlation ID Generator
 * 
 * Generates unique correlation IDs for request tracing.
 * Enables tracking of requests across the entire system.
 */

/**
 * Correlation ID Generator Class
 */
export class CorrelationIdGenerator {
  constructor() {
    this.prefix = 'mcp';
    this.separator = '-';
  }

  /**
   * Generate a new correlation ID
   * @returns {string} Correlation ID
   */
  generate() {
    const timestamp = Date.now().toString(36);
    const random = this.generateRandomString(8);
    const counter = this.getCounter().toString(36);

    return `${this.prefix}${this.separator}${timestamp}${this.separator}${random}${this.separator}${counter}`;
  }

  /**
   * Generate random string
   * @param {number} length - Length of random string
   * @returns {string} Random string
   */
  generateRandomString(length) {
    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let result = '';

    for (let i = 0; i < length; i++) {
      const randomIndex = Math.floor(Math.random() * chars.length);
      result += chars[randomIndex];
    }

    return result;
  }

  /**
   * Get counter value
   * @returns {number} Counter value
   */
  getCounter() {
    if (typeof globalThis !== 'undefined' && globalThis._correlationCounter !== undefined) {
      globalThis._correlationCounter = (globalThis._correlationCounter + 1) % 36;
      return globalThis._correlationCounter;
    } else if (typeof globalThis !== 'undefined') {
      globalThis._correlationCounter = 0;
      return 0;
    }

    return Math.floor(Math.random() * 36);
  }

  /**
   * Validate correlation ID format
   * @param {string} correlationId - Correlation ID to validate
   * @returns {boolean} Validity
   */
  validate(correlationId) {
    const pattern = new RegExp(`^${this.prefix}${this.separator}[a-z0-9]+${this.separator}[a-z0-9]{8}${this.separator}[a-z0-9]+$`);
    return pattern.test(correlationId);
  }

  /**
   * Extract timestamp from correlation ID
   * @param {string} correlationId - Correlation ID
   * @returns {number|null} Timestamp or null if invalid
   */
  extractTimestamp(correlationId) {
    if (!this.validate(correlationId)) {
      return null;
    }

    try {
      const parts = correlationId.split(this.separator);
      const timestamp = parts[1];
      return parseInt(timestamp, 36);
    } catch (error) {
      return null;
    }
  }

  /**
   * Set custom prefix
   * @param {string} prefix - Custom prefix
   */
  setPrefix(prefix) {
    this.prefix = prefix.replace(/[^a-z0-9]/gi, '').toLowerCase();
  }

  /**
   * Get current prefix
   * @returns {string} Current prefix
   */
  getPrefix() {
    return this.prefix;
  }
}

// Export singleton instance
export const correlationIdGenerator = new CorrelationIdGenerator();

/**
 * Generate a new correlation ID
 * @returns {string} Correlation ID
 */
export function generateCorrelationId() {
  return correlationIdGenerator.generate();
}

/**
 * Validate a correlation ID
 * @param {string} correlationId - Correlation ID to validate
 * @returns {boolean} Validity
 */
export function validateCorrelationId(correlationId) {
  return correlationIdGenerator.validate(correlationId);
}

/**
 * Extract timestamp from correlation ID
 * @param {string} correlationId - Correlation ID
 * @returns {number|null} Timestamp or null if invalid
 */
export function extractTimestamp(correlationId) {
  return correlationIdGenerator.extractTimestamp(correlationId);
}
