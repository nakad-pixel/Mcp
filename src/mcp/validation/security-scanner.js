/**
 * Security Scanner
 * 
 * Performs multi-layer security scanning including:
 * - Secret detection using regex patterns
 * - High-entropy detection for unknown secrets
 * - Suspicious code pattern detection
 * - Known vulnerability signatures
 */

import { logger } from '../../utils/logger.js';
import secretPatterns from '../../config/secret-patterns.json' assert { type: 'json' };

/**
 * Security Scanner Class
 */
export class SecurityScanner {
  constructor() {
    this.secretRegexes = this.compileSecretPatterns();
    this.suspiciousPatterns = this.compileSuspiciousPatterns();
  }

  /**
   * Compile secret pattern regexes
   * @returns {Array} Compiled regexes with metadata
   */
  compileSecretPatterns() {
    return secretPatterns.patterns.map(pattern => ({
      name: pattern.name,
      description: pattern.description,
      regex: new RegExp(pattern.regex, pattern.flags || 'gi'),
      severity: pattern.severity || 'high'
    }));
  }

  /**
   * Compile suspicious code patterns
   * @returns {Array} Compiled regexes with metadata
   */
  compileSuspiciousPatterns() {
    return [
      {
        name: 'eval_usage',
        description: 'Use of eval() which can execute arbitrary code',
        regex: /\beval\s*\(/gi,
        severity: 'medium'
      },
      {
        name: 'document_write',
        description: 'Use of document.write() which can lead to XSS',
        regex: /document\.write\s*\(/gi,
        severity: 'medium'
      },
      {
        name: 'innerHTML_assignment',
        description: 'Assignment to innerHTML without sanitization',
        regex: /\.innerHTML\s*=/gi,
        severity: 'medium'
      },
      {
        name: 'debugger_statement',
        description: 'Debugger statement left in production code',
        regex: /debugger;/gi,
        severity: 'low'
      },
      {
        name: 'console_log',
        description: 'Console log statements in production code',
        regex: /console\.(log|debug|info|warn)\s*\(/gi,
        severity: 'low'
      }
    ];
  }

  /**
   * Scan parameters for security issues
   * @param {Object} params - Request parameters
   * @returns {Promise<Object>} Scan result
   */
  async scan(params) {
    const issues = [];
    const contentToScan = this.extractContent(params);

    if (!contentToScan) {
      return { safe: true, issues: [] };
    }

    // Scan for secrets
    const secretIssues = this.scanForSecrets(contentToScan);
    issues.push(...secretIssues);

    // Scan for high-entropy strings
    const entropyIssues = this.scanForHighEntropy(contentToScan);
    issues.push(...entropyIssues);

    // Scan for suspicious patterns
    const suspiciousIssues = this.scanForSuspiciousPatterns(contentToScan);
    issues.push(...suspiciousIssues);

    // Determine overall safety
    const criticalIssues = issues.filter(issue => issue.severity === 'critical');
    const highIssues = issues.filter(issue => issue.severity === 'high');

    const safe = criticalIssues.length === 0 && highIssues.length === 0;

    logger.info('Security scan completed', {
      issuesFound: issues.length,
      critical: criticalIssues.length,
      high: highIssues.length,
      safe
    });

    return {
      safe,
      issues
    };
  }

  /**
   * Extract content from parameters for scanning
   * @param {Object} params - Request parameters
   * @returns {string} Content to scan
   */
  extractContent(params) {
    if (params.content) {
      return params.content;
    }

    if (params.files && Array.isArray(params.files)) {
      return params.files.map(file => file.content || '').join('\n');
    }

    if (params.message) {
      return params.message;
    }

    return null;
  }

  /**
   * Scan for secrets using regex patterns
   * @param {string} content - Content to scan
   * @returns {Array} Found issues
   */
  scanForSecrets(content) {
    const issues = [];

    for (const pattern of this.secretRegexes) {
      const matches = content.match(pattern.regex);
      
      if (matches) {
        issues.push({
          type: 'secret',
          pattern: pattern.name,
          description: pattern.description,
          severity: pattern.severity,
          matches: matches.length,
          sample: this.redactSecret(matches[0])
        });

        logger.warn('Secret detected', {
          pattern: pattern.name,
          matches: matches.length,
          severity: pattern.severity
        });
      }
    }

    return issues;
  }

  /**
   * Scan for high-entropy strings (potential unknown secrets)
   * @param {string} content - Content to scan
   * @returns {Array} Found issues
   */
  scanForHighEntropy(content) {
    const issues = [];
    const words = content.split(/\s+/);
    const ENTROPY_THRESHOLD = 4.5;

    for (const word of words) {
      // Skip short words
      if (word.length < 20) continue;

      // Skip common patterns
      if (this.isCommonPattern(word)) continue;

      // Calculate entropy
      const entropy = this.calculateEntropy(word);

      if (entropy > ENTROPY_THRESHOLD) {
        issues.push({
          type: 'high_entropy',
          description: 'High entropy string detected (potential secret)',
          severity: 'high',
          entropy: entropy.toFixed(2),
          length: word.length,
          sample: this.redactSecret(word)
        });

        logger.warn('High entropy string detected', {
          entropy: entropy.toFixed(2),
          length: word.length
        });
      }
    }

    return issues;
  }

  /**
   * Calculate Shannon entropy of a string
   * @param {string} str - String to analyze
   * @returns {number} Entropy value
   */
  calculateEntropy(str) {
    const freq = {};
    
    for (const char of str) {
      freq[char] = (freq[char] || 0) + 1;
    }

    let entropy = 0;
    const len = str.length;

    for (const char in freq) {
      const p = freq[char] / len;
      entropy -= p * Math.log2(p);
    }

    return entropy;
  }

  /**
   * Check if string matches common non-secret patterns
   * @param {string} str - String to check
   * @returns {boolean}
   */
  isCommonPattern(str) {
    // Skip URLs
    if (str.startsWith('http://') || str.startsWith('https://')) {
      return true;
    }

    // Skip file paths
    if (str.includes('/') || str.includes('\\')) {
      return true;
    }

    // Skip email addresses
    if (str.includes('@') && str.includes('.')) {
      return true;
    }

    // Skip UUID-like strings
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str)) {
      return true;
    }

    return false;
  }

  /**
   * Scan for suspicious code patterns
   * @param {string} content - Content to scan
   * @returns {Array} Found issues
   */
  scanForSuspiciousPatterns(content) {
    const issues = [];

    for (const pattern of this.suspiciousPatterns) {
      const matches = content.match(pattern.regex);
      
      if (matches) {
        issues.push({
          type: 'suspicious_pattern',
          pattern: pattern.name,
          description: pattern.description,
          severity: pattern.severity,
          matches: matches.length
        });

        logger.debug('Suspicious pattern detected', {
          pattern: pattern.name,
          matches: matches.length
        });
      }
    }

    return issues;
  }

  /**
   * Redact a secret for logging
   * @param {string} secret - Secret to redact
   * @returns {string} Redacted secret
   */
  redactSecret(secret) {
    if (secret.length <= 8) {
      return '****';
    }

    return secret.substring(0, 4) + '****' + secret.substring(secret.length - 4);
  }

  /**
   * Add custom secret pattern
   * @param {Object} pattern - Pattern configuration
   */
  addSecretPattern(pattern) {
    this.secretRegexes.push({
      name: pattern.name,
      description: pattern.description,
      regex: new RegExp(pattern.regex, pattern.flags || 'gi'),
      severity: pattern.severity || 'high'
    });

    logger.info('Custom secret pattern added', { name: pattern.name });
  }

  /**
   * Remove secret pattern by name
   * @param {string} name - Pattern name to remove
   */
  removeSecretPattern(name) {
    const index = this.secretRegexes.findIndex(p => p.name === name);
    
    if (index !== -1) {
      this.secretRegexes.splice(index, 1);
      logger.info('Secret pattern removed', { name });
    }
  }
}

// Export singleton instance
export const securityScanner = new SecurityScanner();
