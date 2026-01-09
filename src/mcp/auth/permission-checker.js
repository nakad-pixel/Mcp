/**
 * Permission Checker
 * 
 * Verifies GitHub permissions for operations including:
 * - Repository access
 * - Branch permissions
 * - Action permissions
 * - Organization permissions
 */

import { logger } from '../../utils/logger.js';

/**
 * Permission Checker Class
 */
export class PermissionChecker {
  constructor() {
    this.cache = new Map();
    this.cacheTTL = 300000; // 5 minutes
  }

  /**
   * Check if user has required permissions for an operation
   * @param {string} method - Tool method name
   * @param {Object} params - Operation parameters
   * @param {string} githubToken - GitHub access token
   * @returns {Promise<Object>} Permission check result
   */
  async checkPermissions(method, params, githubToken) {
    try {
      // Different tools require different permission checks
      switch (method) {
        case 'list_repositories':
          return await this.checkListRepositories(params, githubToken);

        case 'fetch_file':
        case 'list_files':
        case 'get_repository_info':
          return await this.checkReadAccess(params, githubToken);

        case 'create_branch':
        case 'create_commit':
        case 'batch_create_commits':
          return await this.checkWriteAccess(params, githubToken);

        case 'trigger_workflow':
          return await this.checkWorkflowAccess(params, githubToken);

        case 'get_workflow_status':
        case 'get_workflow_logs':
          return await this.checkReadAccess(params, githubToken);

        default:
          logger.warn('Unknown method for permission check', { method });
          return { allowed: true };
      }

    } catch (error) {
      logger.error('Permission check error', {
        method,
        error: error.message
      });

      return {
        allowed: false,
        reason: 'Permission check failed'
      };
    }
  }

  /**
   * Check permissions for listing repositories
   * @param {Object} params - Operation parameters
   * @param {string} githubToken - GitHub access token
   * *returns {Promise<Object>} Permission check result
   */
  async checkListRepositories(params, githubToken) {
    try {
      // Make a test request to verify token has repo scope
      const response = await fetch('https://api.github.com/user/repos?per_page=1', {
        headers: {
          'Authorization': `token ${githubToken}`,
          'User-Agent': 'github-mcp-control-plane'
        }
      });

      if (response.status === 401) {
        return {
          allowed: false,
          reason: 'Invalid or expired token'
        };
      }

      if (response.status === 403) {
        return {
          allowed: false,
          reason: 'Token missing required scope (repo or read:org)'
        };
      }

      return { allowed: true };

    } catch (error) {
      logger.error('List repositories permission check failed', {
        error: error.message
      });

      return {
        allowed: false,
        reason: 'Failed to verify permissions'
      };
    }
  }

  /**
   * Check read access to a repository
   * @param {Object} params - Operation parameters
   * @param {string} githubToken - GitHub access token
   * @returns {Promise<Object>} Permission check result
   */
  async checkReadAccess(params, githubToken) {
    if (!params.owner || !params.repo) {
      return {
        allowed: false,
        reason: 'Owner and repo are required'
      };
    }

    try {
      // Check cache first
      const cacheKey = `${params.owner}/${params.repo}:read`;
      const cached = this.cache.get(cacheKey);

      if (cached && Date.now() - cached.timestamp < this.cacheTTL) {
        logger.debug('Using cached permission check', {
          repo: cacheKey,
          allowed: cached.allowed
        });

        return { allowed: cached.allowed };
      }

      // Verify read access with GitHub API
      const response = await fetch(
        `https://api.github.com/repos/${params.owner}/${params.repo}`,
        {
          headers: {
            'Authorization': `token ${githubToken}`,
            'User-Agent': 'github-mcp-control-plane'
          }
        }
      );

      if (response.status === 404) {
        return {
          allowed: false,
          reason: 'Repository not found or no access'
        };
      }

      if (response.status === 401 || response.status === 403) {
        return {
          allowed: false,
          reason: 'No read access to repository'
        };
      }

      // Cache result
      this.cache.set(cacheKey, {
        allowed: true,
        timestamp: Date.now()
      });

      return { allowed: true };

    } catch (error) {
      logger.error('Read access check failed', {
        repo: `${params.owner}/${params.repo}`,
        error: error.message
      });

      return {
        allowed: false,
        reason: 'Failed to verify read access'
      };
    }
  }

  /**
   * Check write access to a repository
   * @param {Object} params - Operation parameters
   * @param {string} githubToken - GitHub access token
   * @returns {Promise<Object>} Permission check result
   */
  async checkWriteAccess(params, githubToken) {
    if (!params.owner || !params.repo) {
      return {
        allowed: false,
        reason: 'Owner and repo are required'
      };
    }

    try {
      // Check cache first
      const cacheKey = `${params.owner}/${params.repo}:write`;
      const cached = this.cache.get(cacheKey);

      if (cached && Date.now() - cached.timestamp < this.cacheTTL) {
        logger.debug('Using cached permission check', {
          repo: cacheKey,
          allowed: cached.allowed
        });

        return { allowed: cached.allowed };
      }

      // Verify write access by attempting to get branch info
      // If we can get branch info with push permission, we have write access
      const branch = params.branch || 'main';
      const response = await fetch(
        `https://api.github.com/repos/${params.owner}/${params.repo}/branches/${branch}`,
        {
          headers: {
            'Authorization': `token ${githubToken}`,
            'User-Agent': 'github-mcp-control-plane'
          }
        }
      );

      if (response.status === 404) {
        // Branch might not exist, check if we have write access to repo
        const repoResponse = await fetch(
          `https://api.github.com/repos/${params.owner}/${params.repo}`,
          {
            headers: {
              'Authorization': `token ${githubToken}`,
              'User-Agent': 'github-mcp-control-plane'
            }
          }
        );

        if (repoResponse.ok) {
          const repo = await repoResponse.json();
          const permissions = repo.permissions;

          if (permissions && permissions.push) {
            // Cache result
            this.cache.set(cacheKey, {
              allowed: true,
              timestamp: Date.now()
            });

            return { allowed: true };
          }
        }

        return {
          allowed: false,
          reason: 'No write access to repository'
        };
      }

      if (response.status === 401 || response.status === 403) {
        return {
          allowed: false,
          reason: 'No write access to repository'
        };
      }

      // Cache result
      this.cache.set(cacheKey, {
        allowed: true,
        timestamp: Date.now()
      });

      return { allowed: true };

    } catch (error) {
      logger.error('Write access check failed', {
        repo: `${params.owner}/${params.repo}`,
        error: error.message
      });

      return {
        allowed: false,
        reason: 'Failed to verify write access'
      };
    }
  }

  /**
   * Check workflow access
   * @param {Object} params - Operation parameters
   * @param {string} githubToken - GitHub access token
   * @returns {Promise<Object>} Permission check result
   */
  async checkWorkflowAccess(params, githubToken) {
    if (!params.owner || !params.repo || !params.workflowId) {
      return {
        allowed: false,
        reason: 'Owner, repo, and workflowId are required'
      };
    }

    try {
      // Check cache first
      const cacheKey = `${params.owner}/${params.repo}:workflow`;
      const cached = this.cache.get(cacheKey);

      if (cached && Date.now() - cached.timestamp < this.cacheTTL) {
        logger.debug('Using cached permission check', {
          repo: cacheKey,
          allowed: cached.allowed
        });

        return { allowed: cached.allowed };
      }

      // Verify workflow access with GitHub API
      const response = await fetch(
        `https://api.github.com/repos/${params.owner}/${params.repo}/actions/workflows/${params.workflowId}`,
        {
          headers: {
            'Authorization': `token ${githubToken}`,
            'User-Agent': 'github-mcp-control-plane'
          }
        }
      );

      if (response.status === 404) {
        return {
          allowed: false,
          reason: 'Workflow not found or no access'
        };
      }

      if (response.status === 401 || response.status === 403) {
        return {
          allowed: false,
          reason: 'No workflow access'
        };
      }

      // Cache result
      this.cache.set(cacheKey, {
        allowed: true,
        timestamp: Date.now()
      });

      return { allowed: true };

    } catch (error) {
      logger.error('Workflow access check failed', {
        repo: `${params.owner}/${params.repo}`,
        error: error.message
      });

      return {
        allowed: false,
        reason: 'Failed to verify workflow access'
      };
    }
  }

  /**
   * Check organization permissions
   * @param {string} org - Organization name
   * @param {string} githubToken - GitHub access token
   * @returns {Promise<Object>} Permission check result
   */
  async checkOrganizationAccess(org, githubToken) {
    try {
      const response = await fetch(
        `https://api.github.com/orgs/${org}/memberships?current=true`,
        {
          headers: {
            'Authorization': `token ${githubToken}`,
            'User-Agent': 'github-mcp-control-plane'
          }
        }
      );

      if (!response.ok) {
        return {
          allowed: false,
          reason: 'No organization access'
        };
      }

      const membership = await response.json();
      const role = membership.role;

      return {
        allowed: true,
        role
      };

    } catch (error) {
      logger.error('Organization access check failed', {
        org,
        error: error.message
      });

      return {
        allowed: false,
        reason: 'Failed to verify organization access'
      };
    }
  }

  /**
   * Clear permission cache
   */
  clearCache() {
    this.cache.clear();
    logger.info('Permission cache cleared');
  }

  /**
   * Get cache statistics
   * @returns {Object} Cache stats
   */
  getCacheStats() {
    return {
      size: this.cache.size,
      ttl: this.cacheTTL
    };
  }
}

// Export singleton instance
export const permissionChecker = new PermissionChecker();
