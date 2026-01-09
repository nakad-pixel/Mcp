/**
 * Policy Enforcer
 * 
 * Enforces authorization policies including:
 * - Repository-level access control
 * - Branch protection rules
 * - File path restrictions
 * - User-based permissions
 * - Time-based restrictions
 */

import { logger } from '../../utils/logger.js';
import policyRules from '../../config/policy-rules.json' assert { type: 'json' };

/**
 * Policy Enforcer Class
 */
export class PolicyEnforcer {
  constructor() {
    this.policies = policyRules.policies || [];
    this.cache = new Map();
    this.cacheTTL = 300000; // 5 minutes
  }

  /**
   * Check if an operation is allowed based on policies
   * @param {string} method - Tool method name
   * @param {Object} params - Operation parameters
   * @param {string} userId - User ID
   * @returns {Promise<Object>} Check result
   */
  async check(method, params, userId) {
    const applicablePolicies = this.getApplicablePolicies(method);

    if (applicablePolicies.length === 0) {
      logger.debug('No applicable policies', { method });
      return { allowed: true };
    }

    logger.info('Checking policies', {
      method,
      userId,
      policyCount: applicablePolicies.length
    });

    for (const policy of applicablePolicies) {
      const result = await this.evaluatePolicy(policy, params, userId);
      
      if (!result.allowed) {
        logger.warn('Policy violation', {
          policy: policy.name,
          userId,
          reason: result.reason
        });

        return {
          allowed: false,
          violation: {
            policy: policy.name,
            reason: result.reason,
            details: result.details
          }
        };
      }
    }

    logger.info('All policies passed', { method, userId });
    return { allowed: true };
  }

  /**
   * Get policies applicable to a method
   * @param {string} method - Tool method name
   * @returns {Array} Applicable policies
   */
  getApplicablePolicies(method) {
    return this.policies.filter(policy => {
      if (!policy.tools || !Array.isArray(policy.tools)) {
        return false;
      }

      return policy.tools.includes(method) || policy.tools.includes('*');
    });
  }

  /**
   * Evaluate a single policy
   * @param {Object} policy - Policy configuration
   * @param {Object} params - Operation parameters
   * @param {string} userId - User ID
   * @returns {Promise<Object>} Evaluation result
   */
  async evaluatePolicy(policy, params, userId) {
    const { conditions } = policy;

    if (!conditions) {
      return { allowed: true };
    }

    // Check repository conditions
    if (conditions.repository) {
      const repoResult = this.checkRepositoryConditions(
        conditions.repository,
        params
      );
      
      if (!repoResult.allowed) {
        return repoResult;
      }
    }

    // Check branch conditions
    if (conditions.branch && params.branch) {
      const branchResult = this.checkBranchConditions(
        conditions.branch,
        params.branch
      );
      
      if (!branchResult.allowed) {
        return branchResult;
      }
    }

    // Check file path conditions
    if (conditions.files && params.files) {
      const fileResult = this.checkFileConditions(
        conditions.files,
        params.files
      );
      
      if (!fileResult.allowed) {
        return fileResult;
      }
    }

    // Check user conditions
    if (conditions.users) {
      const userResult = this.checkUserConditions(
        conditions.users,
        userId
      );
      
      if (!userResult.allowed) {
        return userResult;
      }
    }

    // Check time-based conditions
    if (conditions.time) {
      const timeResult = this.checkTimeConditions(conditions.time);
      
      if (!timeResult.allowed) {
        return timeResult;
      }
    }

    return { allowed: true };
  }

  /**
   * Check repository conditions
   * @param {Object} conditions - Repository conditions
   * @param {Object} params - Operation parameters
   * @returns {Object} Check result
   */
  checkRepositoryConditions(conditions, params) {
    const repository = params.repository;

    if (!repository) {
      return { allowed: false, reason: 'Repository not specified' };
    }

    // Check allowed patterns
    if (conditions.allowedPatterns) {
      const allowed = conditions.allowedPatterns.some(pattern => {
        return this.matchPattern(pattern, repository);
      });

      if (!allowed) {
        return {
          allowed: false,
          reason: 'Repository not in allowed list',
          details: { repository, allowedPatterns: conditions.allowedPatterns }
        };
      }
    }

    // Check blocked patterns
    if (conditions.blockedPatterns) {
      const blocked = conditions.blockedPatterns.some(pattern => {
        return this.matchPattern(pattern, repository);
      });

      if (blocked) {
        return {
          allowed: false,
          reason: 'Repository is blocked',
          details: { repository, blockedPatterns: conditions.blockedPatterns }
        };
      }
    }

    return { allowed: true };
  }

  /**
   * Check branch conditions
   * @param {Object} conditions - Branch conditions
   * @param {string} branch - Branch name
   * @returns {Object} Check result
   */
  checkBranchConditions(conditions, branch) {
    // Check blocked patterns
    if (conditions.blockedPatterns) {
      const blocked = conditions.blockedPatterns.some(pattern => {
        return this.matchPattern(pattern, branch);
      });

      if (blocked) {
        return {
          allowed: false,
          reason: 'Branch is protected',
          details: { branch, blockedPatterns: conditions.blockedPatterns }
        };
      }
    }

    // Check required patterns
    if (conditions.requiredPatterns) {
      const matches = conditions.requiredPatterns.some(pattern => {
        return this.matchPattern(pattern, branch);
      });

      if (!matches) {
        return {
          allowed: false,
          reason: 'Branch does not match required pattern',
          details: { branch, requiredPatterns: conditions.requiredPatterns }
        };
      }
    }

    return { allowed: true };
  }

  /**
   * Check file conditions
   * @param {Object} conditions - File conditions
   * @param {Array} files - Files to check
   * @returns {Object} Check result
   */
  checkFileConditions(conditions, files) {
    const filePaths = files.map(f => f.path);

    // Check blocked paths
    if (conditions.blockedPaths) {
      for (const path of filePaths) {
        const blocked = conditions.blockedPaths.some(blockedPath => {
          return this.matchPattern(blockedPath, path);
        });

        if (blocked) {
          return {
            allowed: false,
            reason: 'File path is blocked',
            details: { path, blockedPaths: conditions.blockedPaths }
          };
        }
      }
    }

    // Check allowed extensions
    if (conditions.allowedExtensions) {
      for (const file of files) {
        const extension = this.getFileExtension(file.path);
        
        if (!conditions.allowedExtensions.includes(extension)) {
          return {
            allowed: false,
            reason: 'File extension not allowed',
            details: {
              path: file.path,
              extension,
              allowedExtensions: conditions.allowedExtensions
            }
          };
        }
      }
    }

    return { allowed: true };
  }

  /**
   * Check user conditions
   * @param {Object} conditions - User conditions
   * @param {string} userId - User ID
   * @returns {Object} Check result
   */
  checkUserConditions(conditions, userId) {
    // Check allowed users
    if (conditions.allowedUsers) {
      if (!conditions.allowedUsers.includes(userId)) {
        return {
          allowed: false,
          reason: 'User not in allowed list'
        };
      }
    }

    // Check blocked users
    if (conditions.blockedUsers) {
      if (conditions.blockedUsers.includes(userId)) {
        return {
          allowed: false,
          reason: 'User is blocked'
        };
      }
    }

    return { allowed: true };
  }

  /**
   * Check time-based conditions
   * @param {Object} conditions - Time conditions
   * @returns {Object} Check result
   */
  checkTimeConditions(conditions) {
    const now = new Date();
    const currentHour = now.getUTCHours();
    const currentDay = now.getUTCDay();

    // Check allowed hours
    if (conditions.allowedHours) {
      if (!conditions.allowedHours.includes(currentHour)) {
        return {
          allowed: false,
          reason: 'Operation not allowed at this time',
          details: {
            currentHour,
            allowedHours: conditions.allowedHours
          }
        };
      }
    }

    // Check allowed days
    if (conditions.allowedDays) {
      if (!conditions.allowedDays.includes(currentDay)) {
        return {
          allowed: false,
          reason: 'Operation not allowed on this day',
          details: {
            currentDay,
            allowedDays: conditions.allowedDays
          }
        };
      }
    }

    return { allowed: true };
  }

  /**
   * Match a pattern against a string (supports wildcards)
   * @param {string} pattern - Pattern to match
   * @param {string} str - String to match against
   * @returns {boolean}
   */
  matchPattern(pattern, str) {
    // Convert wildcard pattern to regex
    const regexPattern = pattern
      .replace(/\*/g, '.*')
      .replace(/\?/g, '.');

    const regex = new RegExp(`^${regexPattern}$`, 'i');
    return regex.test(str);
  }

  /**
   * Get file extension
   * @param {string} path - File path
   * @returns {string} File extension
   */
  getFileExtension(path) {
    const parts = path.split('.');
    return parts.length > 1 ? parts[parts.length - 1].toLowerCase() : '';
  }

  /**
   * Add a new policy
   * @param {Object} policy - Policy configuration
   */
  addPolicy(policy) {
    if (!policy.name) {
      throw new Error('Policy must have a name');
    }

    // Check for existing policy with same name
    const existingIndex = this.policies.findIndex(p => p.name === policy.name);
    
    if (existingIndex !== -1) {
      this.policies[existingIndex] = policy;
    } else {
      this.policies.push(policy);
    }

    // Clear cache
    this.cache.clear();

    logger.info('Policy added/updated', { name: policy.name });
  }

  /**
   * Remove a policy by name
   * @param {string} name - Policy name
   */
  removePolicy(name) {
    const index = this.policies.findIndex(p => p.name === name);
    
    if (index !== -1) {
      this.policies.splice(index, 1);
      this.cache.clear();
      logger.info('Policy removed', { name });
    }
  }

  /**
   * Get all policies
   * @returns {Array} All policies
   */
  getPolicies() {
    return this.policies;
  }

  /**
   * Clear policy cache
   */
  clearCache() {
    this.cache.clear();
    logger.info('Policy cache cleared');
  }
}

// Export singleton instance
export const policyEnforcer = new PolicyEnforcer();
