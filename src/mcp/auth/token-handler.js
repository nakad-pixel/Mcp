/**
 * Token Handler
 * 
 * Handles token validation and management including:
 * - JWT token validation
 * - GitHub token extraction
 * - Token expiration checking
 * - Token refresh handling
 */

import { logger } from '../../utils/logger.js';

/**
 * Token Handler Class
 */
export class TokenHandler {
  constructor() {
    this.tokenCache = new Map();
    this.cacheTTL = 300000; // 5 minutes
  }

  /**
   * Validate authentication token
   * @param {string} authHeader - Authorization header value
   * @param {Object} env - Environment variables
   * @returns {Promise<Object>} Validation result
   */
  async validateToken(authHeader, env) {
    try {
      if (!authHeader) {
        return {
          valid: false,
          reason: 'Missing authorization header'
        };
      }

      // Extract token from header
      const token = this.extractToken(authHeader);
      
      if (!token) {
        return {
          valid: false,
          reason: 'Invalid authorization header format'
        };
      }

      // Check if it's a JWT token
      if (this.isJWT(token)) {
        return await this.validateJWT(token, env);
      }

      // Otherwise, treat as GitHub personal access token
      return await this.validateGitHubToken(token, env);

    } catch (error) {
      logger.error('Token validation error', {
        error: error.message
      });

      return {
        valid: false,
        reason: 'Token validation failed'
      };
    }
  }

  /**
   * Extract token from authorization header
   * @param {string} authHeader - Authorization header value
   * @returns {string|null} Token or null
   */
  extractToken(authHeader) {
    if (!authHeader) {
      return null;
    }

    // Support both "Bearer" and "token" prefixes
    const parts = authHeader.trim().split(/\s+/);

    if (parts.length === 1) {
      // Token without prefix
      return parts[0];
    }

    if (parts.length === 2) {
      const [scheme, token] = parts;

      if (scheme.toLowerCase() === 'bearer' || scheme.toLowerCase() === 'token') {
        return token;
      }
    }

    return null;
  }

  /**
   * Check if token is a JWT
   * @param {string} token - Token to check
   * @returns {boolean}
   */
  isJWT(token) {
    const parts = token.split('.');

    return parts.length === 3 && parts.every(part => {
      try {
        return atob(part).length > 0;
      } catch {
        return false;
      }
    });
  }

  /**
   * Validate JWT token
   * @param {string} token - JWT token
   * @param {Object} env - Environment variables
   * @returns {Promise<Object>} Validation result
   */
  async validateJWT(token, env) {
    try {
      // Split token into parts
      const [headerB64, payloadB64, signatureB64] = token.split('.');

      // Decode header
      const header = JSON.parse(atob(headerB64));

      // Decode payload
      const payload = JSON.parse(atob(payloadB64));

      // Check algorithm
      if (header.alg !== 'HS256') {
        logger.warn('Invalid JWT algorithm', { alg: header.alg });
        return {
          valid: false,
          reason: 'Invalid JWT algorithm'
        };
      }

      // Check expiration
      if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) {
        logger.warn('JWT token expired', {
          exp: payload.exp,
          now: Math.floor(Date.now() / 1000)
        });

        return {
          valid: false,
          reason: 'Token expired'
        };
      }

      // Check not before
      if (payload.nbf && payload.nbf > Math.floor(Date.now() / 1000)) {
        return {
          valid: false,
          reason: 'Token not yet valid'
        };
      }

      // Check issuer
      if (payload.iss && !this.isValidIssuer(payload.iss)) {
        return {
          valid: false,
          reason: 'Invalid token issuer'
        };
      }

      // Validate signature
      const isValidSignature = await this.verifyJWTSignature(
        token,
        env.JWT_SECRET
      );

      if (!isValidSignature) {
        return {
          valid: false,
          reason: 'Invalid token signature'
        };
      }

      // Extract user info
      const userId = payload.sub || payload.user_id || payload.userId;

      if (!userId) {
        return {
          valid: false,
          reason: 'Token missing user identifier'
        };
      }

      // Extract GitHub token if present
      const githubToken = payload.github_token || payload.githubToken;

      if (!githubToken) {
        return {
          valid: false,
          reason: 'Token missing GitHub access token'
        };
      }

      logger.info('JWT validation successful', {
        userId,
        issuer: payload.iss
      });

      return {
        valid: true,
        userId,
        githubToken,
        tokenType: 'JWT',
        expiresAt: payload.exp
      };

    } catch (error) {
      logger.error('JWT validation error', {
        error: error.message
      });

      return {
        valid: false,
        reason: 'Invalid JWT token'
      };
    }
  }

  /**
   * Verify JWT signature
   * @param {string} token - JWT token
   * @param {string} secret - Secret key
   * @returns {Promise<boolean>}
   */
  async verifyJWTSignature(token, secret) {
    // Note: In a production environment, use a proper JWT library like jsonwebtoken
    // This is a simplified implementation for the Cloudflare Workers environment
    
    try {
      // For now, we'll do basic validation
      // In production, implement proper HMAC-SHA256 verification
      
      const [headerB64, payloadB64, signatureB64] = token.split('.');
      const data = `${headerB64}.${payloadB64}`;
      
      // Import crypto for signature verification
      const encoder = new TextEncoder();
      const keyData = encoder.encode(secret);
      const dataData = encoder.encode(data);

      const key = await crypto.subtle.importKey(
        'raw',
        keyData,
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign', 'verify']
      );

      const signature = await crypto.subtle.sign(
        'HMAC',
        key,
        dataData
      );

      // Convert to base64url
      const signatureB64Url = this.base64UrlEncode(signature);

      return signatureB64Url === signatureB64;

    } catch (error) {
      logger.error('Signature verification error', {
        error: error.message
      });

      return false;
    }
  }

  /**
   * Encode ArrayBuffer to base64url
   * @param {ArrayBuffer} buffer - Buffer to encode
   * @returns {string} Base64url string
   */
  base64UrlEncode(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    bytes.forEach(b => binary += String.fromCharCode(b));
    return btoa(binary)
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=/g, '');
  }

  /**
   * Check if issuer is valid
   * @param {string} issuer - Token issuer
   * @returns {boolean}
   */
  isValidIssuer(issuer) {
    // In production, maintain a list of valid issuers
    const validIssuers = [
      'github-mcp-control-plane',
      'https://github.com/mcp-control-plane'
    ];

    return validIssuers.includes(issuer);
  }

  /**
   * Validate GitHub personal access token
   * @param {string} token - GitHub token
   * @param {Object} env - Environment variables
   * @returns {Promise<Object>} Validation result
   */
  async validateGitHubToken(token, env) {
    // Check cache first
    const cacheKey = this.hashToken(token);
    const cached = this.tokenCache.get(cacheKey);

    if (cached && Date.now() - cached.timestamp < this.cacheTTL) {
      logger.debug('Using cached token validation', {
        userId: cached.userId
      });

      return {
        valid: true,
        userId: cached.userId,
        githubToken: token,
        tokenType: 'GitHub'
      };
    }

    try {
      // Validate token with GitHub API
      const response = await fetch('https://api.github.com/user', {
        headers: {
          'Authorization': `token ${token}`,
          'User-Agent': 'github-mcp-control-plane'
        }
      });

      if (!response.ok) {
        logger.warn('GitHub token validation failed', {
          status: response.status
        });

        return {
          valid: false,
          reason: 'Invalid GitHub token'
        };
      }

      const user = await response.json();
      const userId = user.id.toString();

      // Cache validation result
      this.tokenCache.set(cacheKey, {
        userId,
        timestamp: Date.now()
      });

      logger.info('GitHub token validation successful', {
        userId,
        login: user.login
      });

      return {
        valid: true,
        userId,
        githubToken: token,
        tokenType: 'GitHub'
      };

    } catch (error) {
      logger.error('GitHub token validation error', {
        error: error.message
      });

      return {
        valid: false,
        reason: 'GitHub token validation failed'
      };
    }
  }

  /**
   * Hash token for caching
   * @param {string} token - Token to hash
   * @returns {string} Hash
   */
  hashToken(token) {
    // Simple hash for cache key (not cryptographic)
    let hash = 0;
    for (let i = 0; i < token.length; i++) {
      const char = token.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash = hash & hash;
    }
    return hash.toString(36);
  }

  /**
   * Clear token cache
   */
  clearCache() {
    this.tokenCache.clear();
    logger.info('Token cache cleared');
  }

  /**
   * Get cache statistics
   * @returns {Object} Cache stats
   */
  getCacheStats() {
    return {
      size: this.tokenCache.size,
      ttl: this.cacheTTL
    };
  }
}

// Export singleton instance
export const tokenHandler = new TokenHandler();
