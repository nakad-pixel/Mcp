/**
 * Dependency Checker
 * 
 * Checks for known vulnerabilities in dependencies using OSV (Open Source Vulnerabilities) API.
 * Supports multiple package managers: npm, pip, maven, gradle, etc.
 */

import { logger } from '../../utils/logger.js';

/**
 * Dependency Checker Class
 */
export class DependencyChecker {
  constructor() {
    this.osvApiUrl = 'https://api.osv.dev/v1';
    this.cache = new Map();
    this.cacheTTL = 3600000; // 1 hour
  }

  /**
   * Check dependencies for vulnerabilities
   * @param {Object} params - Operation parameters
   * @returns {Promise<Object>} Check result
   */
  async check(params) {
    try {
      const dependencies = this.extractDependencies(params);

      if (dependencies.length === 0) {
        logger.debug('No dependencies to check');
        return { vulnerabilities: [] };
      }

      logger.info('Checking dependencies', {
        count: dependencies.length
      });

      const vulnerabilities = [];

      for (const dep of dependencies) {
        const result = await this.checkDependency(dep);
        
        if (result.vulnerabilities && result.vulnerabilities.length > 0) {
          vulnerabilities.push({
            dependency: dep,
            vulnerabilities: result.vulnerabilities
          });
        }
      }

      logger.info('Dependency check completed', {
        total: dependencies.length,
        vulnerable: vulnerabilities.length
      });

      return { vulnerabilities };

    } catch (error) {
      logger.error('Dependency check failed', {
        error: error.message
      });

      // Don't fail the entire operation on dependency check errors
      return { vulnerabilities: [] };
    }
  }

  /**
   * Extract dependencies from parameters
   * @param {Object} params - Operation parameters
   * @returns {Array} Dependencies to check
   */
  extractDependencies(params) {
    const dependencies = [];

    // Extract from package.json content
    if (params.content) {
      const deps = this.parsePackageJson(params.content);
      dependencies.push(...deps);
    }

    // Extract from files
    if (params.files && Array.isArray(params.files)) {
      for (const file of params.files) {
        if (file.content) {
          if (file.path.includes('package.json')) {
            const deps = this.parsePackageJson(file.content);
            dependencies.push(...deps);
          } else if (file.path.includes('requirements.txt')) {
            const deps = this.parseRequirementsTxt(file.content);
            dependencies.push(...deps);
          } else if (file.path.includes('pom.xml')) {
            const deps = this.parsePomXml(file.content);
            dependencies.push(...deps);
          }
        }
      }
    }

    return dependencies;
  }

  /**
   * Parse package.json for dependencies
   * @param {string} content - package.json content
   * @returns {Array} Dependencies
   */
  parsePackageJson(content) {
    try {
      const pkg = JSON.parse(content);
      const dependencies = [];

      // Check regular dependencies
      if (pkg.dependencies) {
        for (const [name, version] of Object.entries(pkg.dependencies)) {
          dependencies.push({
            ecosystem: 'npm',
            name,
            version: this.cleanVersion(version)
          });
        }
      }

      // Check dev dependencies
      if (pkg.devDependencies) {
        for (const [name, version] of Object.entries(pkg.devDependencies)) {
          dependencies.push({
            ecosystem: 'npm',
            name,
            version: this.cleanVersion(version),
            isDev: true
          });
        }
      }

      return dependencies;

    } catch (error) {
      logger.warn('Failed to parse package.json', {
        error: error.message
      });
      return [];
    }
  }

  /**
   * Parse requirements.txt for Python dependencies
   * @param {string} content - requirements.txt content
   * @returns {Array} Dependencies
   */
  parseRequirementsTxt(content) {
    const dependencies = [];
    const lines = content.split('\n');

    for (const line of lines) {
      const trimmed = line.trim();

      // Skip empty lines and comments
      if (!trimmed || trimmed.startsWith('#')) {
        continue;
      }

      // Parse package and version
      const match = trimmed.match(/^([a-zA-Z0-9_-]+)([=<>!~]+)?(.+)?$/);
      
      if (match) {
        dependencies.push({
          ecosystem: 'PyPI',
          name: match[1],
          version: match[3] || '*'
        });
      }
    }

    return dependencies;
  }

  /**
   * Parse pom.xml for Maven dependencies
   * @param {string} content - pom.xml content
   * @returns {Array} Dependencies
   */
  parsePomXml(content) {
    try {
      const dependencies = [];

      // Simple regex-based parsing (for production, use proper XML parser)
      const depRegex = /<dependency>[\s\S]*?<groupId>([^<]+)<\/groupId>[\s\S]*?<artifactId>([^<]+)<\/artifactId>[\s\S]*?<version>([^<]+)<\/version>[\s\S]*?<\/dependency>/g;

      let match;
      while ((match = depRegex.exec(content)) !== null) {
        dependencies.push({
          ecosystem: 'Maven',
          name: `${match[1]}:${match[2]}`,
          version: match[3]
        });
      }

      return dependencies;

    } catch (error) {
      logger.warn('Failed to parse pom.xml', {
        error: error.message
      });
      return [];
    }
  }

  /**
   * Clean version string
   * @param {string} version - Version string with semver operators
   * @returns {string} Clean version
   */
  cleanVersion(version) {
    if (!version) return '*';

    // Remove semver operators and keep base version
    return version.replace(/^[^0-9]*/, '');
  }

  /**
   * Check a single dependency for vulnerabilities
   * @param {Object} dependency - Dependency info
   * @returns {Promise<Object>} Vulnerability check result
   */
  async checkDependency(dependency) {
    const cacheKey = `${dependency.ecosystem}:${dependency.name}:${dependency.version}`;

    // Check cache
    const cached = this.getFromCache(cacheKey);
    if (cached) {
      return cached;
    }

    try {
      // Query OSV API
      const response = await this.queryOSV(dependency);
      
      const result = {
        dependency,
        vulnerabilities: response.vulns || []
      };

      // Cache result
      this.addToCache(cacheKey, result);

      return result;

    } catch (error) {
      logger.warn('Failed to check dependency', {
        dependency: dependency.name,
        error: error.message
      });

      return {
        dependency,
        vulnerabilities: []
      };
    }
  }

  /**
   * Query OSV API for vulnerabilities
   * @param {Object} dependency - Dependency info
   * @returns {Promise<Object>} OSV API response
   */
  async queryOSV(dependency) {
    const query = {
      package: {
        name: dependency.name,
        ecosystem: dependency.ecosystem
      },
      version: dependency.version
    };

    const response = await fetch(`${this.osvApiUrl}/query`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(query)
    });

    if (!response.ok) {
      throw new Error(`OSV API error: ${response.status}`);
    }

    return await response.json();
  }

  /**
   * Get value from cache
   * @param {string} key - Cache key
   * @returns {Object|null} Cached value or null
   */
  getFromCache(key) {
    const cached = this.cache.get(key);

    if (!cached) {
      return null;
    }

    // Check if cache is expired
    if (Date.now() - cached.timestamp > this.cacheTTL) {
      this.cache.delete(key);
      return null;
    }

    return cached.value;
  }

  /**
   * Add value to cache
   * @param {string} key - Cache key
   * @param {Object} value - Value to cache
   */
  addToCache(key, value) {
    this.cache.set(key, {
      value,
      timestamp: Date.now()
    });
  }

  /**
   * Clear cache
   */
  clearCache() {
    this.cache.clear();
    logger.info('Dependency checker cache cleared');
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
export const dependencyChecker = new DependencyChecker();
