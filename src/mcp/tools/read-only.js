/**
 * Read-Only Tools
 * 
 * Tools for read-only GitHub operations including:
 * - List repositories
 * - Fetch file contents
 * - List files in directories
 * - Get repository information
 */

import { logger } from '../../utils/logger.js';
import { retryHandler } from '../../utils/retry-handler.js';

/**
 * List Repositories Tool
 */
export class ListRepositoriesTool {
  async execute(params, env, ctx, correlationId) {
    logger.info('Executing list_repositories', { correlationId, params });

    const { perPage = 30, page = 1, visibility, type } = params;

    const url = new URL('https://api.github.com/user/repos');
    url.searchParams.append('per_page', perPage.toString());
    url.searchParams.append('page', page.toString());
    
    if (visibility) {
      url.searchParams.append('visibility', visibility);
    }

    if (type) {
      url.searchParams.append('type', type);
    }

    const response = await retryHandler.execute(
      () => fetch(url.toString(), {
        headers: {
          'Authorization': `token ${env.GITHUB_TOKEN}`,
          'User-Agent': 'github-mcp-control-plane',
          'Accept': 'application/vnd.github.v3+json'
        }
      }),
      { correlationId, operation: 'list_repositories' }
    );

    if (!response.ok) {
      throw new Error(`GitHub API error: ${response.status} ${response.statusText}`);
    }

    const repositories = await response.json();

    logger.info('List repositories successful', {
      correlationId,
      count: repositories.length
    });

    return {
      repositories: repositories.map(repo => ({
        id: repo.id,
        name: repo.name,
        fullName: repo.full_name,
        owner: repo.owner.login,
        private: repo.private,
        description: repo.description,
        language: repo.language,
        url: repo.html_url,
        createdAt: repo.created_at,
        updatedAt: repo.updated_at
      })),
      totalCount: parseInt(response.headers.get('x-total-count') || repositories.length.toString()),
      page,
      perPage
    };
  }

  getMetadata() {
    return {
      name: 'list_repositories',
      category: 'read-only',
      description: 'List repositories accessible to the authenticated user',
      requiredPermissions: ['read:org', 'repo']
    };
  }
}

/**
 * Fetch File Tool
 */
export class FetchFileTool {
  async execute(params, env, ctx, correlationId) {
    logger.info('Executing fetch_file', { correlationId, params });

    const { owner, repo, path, ref } = params;

    const url = new URL(`https://api.github.com/repos/${owner}/${repo}/contents/${path}`);
    
    if (ref) {
      url.searchParams.append('ref', ref);
    }

    const response = await retryHandler.execute(
      () => fetch(url.toString(), {
        headers: {
          'Authorization': `token ${env.GITHUB_TOKEN}`,
          'User-Agent': 'github-mcp-control-plane',
          'Accept': 'application/vnd.github.v3+json'
        }
      }),
      { correlationId, operation: 'fetch_file' }
    );

    if (!response.ok) {
      if (response.status === 404) {
        throw new Error('File not found');
      }
      throw new Error(`GitHub API error: ${response.status} ${response.statusText}`);
    }

    const fileData = await response.json();

    // Decode base64 content if it's a file
    let content = fileData.content;
    if (fileData.encoding === 'base64' && content) {
      content = atob(content);
    }

    logger.info('Fetch file successful', {
      correlationId,
      owner,
      repo,
      path
    });

    return {
      name: fileData.name,
      path: fileData.path,
      size: fileData.size,
      sha: fileData.sha,
      content,
      encoding: fileData.encoding,
      type: fileData.type,
      url: fileData.html_url
    };
  }

  getMetadata() {
    return {
      name: 'fetch_file',
      category: 'read-only',
      description: 'Fetch file contents from a repository',
      requiredPermissions: ['repo']
    };
  }
}

/**
 * List Files Tool
 */
export class ListFilesTool {
  async execute(params, env, ctx, correlationId) {
    logger.info('Executing list_files', { correlationId, params });

    const { owner, repo, path = '', ref } = params;

    const url = new URL(`https://api.github.com/repos/${owner}/${repo}/contents/${path}`);
    
    if (ref) {
      url.searchParams.append('ref', ref);
    }

    const response = await retryHandler.execute(
      () => fetch(url.toString(), {
        headers: {
          'Authorization': `token ${env.GITHUB_TOKEN}`,
          'User-Agent': 'github-mcp-control-plane',
          'Accept': 'application/vnd.github.v3+json'
        }
      }),
      { correlationId, operation: 'list_files' }
    );

    if (!response.ok) {
      if (response.status === 404) {
        throw new Error('Path not found');
      }
      throw new Error(`GitHub API error: ${response.status} ${response.statusText}`);
    }

    const items = await response.json();

    const files = Array.isArray(items) ? items.map(item => ({
      name: item.name,
      path: item.path,
      type: item.type,
      size: item.size,
      sha: item.sha,
      url: item.html_url
    })) : [items];

    logger.info('List files successful', {
      correlationId,
      owner,
      repo,
      path,
      count: files.length
    });

    return {
      files,
      count: files.length
    };
  }

  getMetadata() {
    return {
      name: 'list_files',
      category: 'read-only',
      description: 'List files in a directory',
      requiredPermissions: ['repo']
    };
  }
}

/**
 * Get Repository Info Tool
 */
export class GetRepositoryInfoTool {
  async execute(params, env, ctx, correlationId) {
    logger.info('Executing get_repository_info', { correlationId, params });

    const { owner, repo } = params;

    const response = await retryHandler.execute(
      () => fetch(`https://api.github.com/repos/${owner}/${repo}`, {
        headers: {
          'Authorization': `token ${env.GITHUB_TOKEN}`,
          'User-Agent': 'github-mcp-control-plane',
          'Accept': 'application/vnd.github.v3+json'
        }
      }),
      { correlationId, operation: 'get_repository_info' }
    );

    if (!response.ok) {
      if (response.status === 404) {
        throw new Error('Repository not found');
      }
      throw new Error(`GitHub API error: ${response.status} ${response.statusText}`);
    }

    const repository = await response.json();

    logger.info('Get repository info successful', {
      correlationId,
      owner,
      repo
    });

    return {
      id: repository.id,
      name: repository.name,
      fullName: repository.full_name,
      owner: {
        login: repository.owner.login,
        type: repository.owner.type
      },
      private: repository.private,
      description: repository.description,
      language: repository.language,
      defaultBranch: repository.default_branch,
      createdAt: repository.created_at,
      updatedAt: repository.updated_at,
      pushedAt: repository.pushed_at,
      size: repository.size,
      stars: repository.stargazers_count,
      watchers: repository.watchers_count,
      forks: repository.forks_count,
      openIssues: repository.open_issues_count,
      url: repository.html_url,
      cloneUrl: repository.clone_url,
      permissions: repository.permissions
    };
  }

  getMetadata() {
    return {
      name: 'get_repository_info',
      category: 'read-only',
      description: 'Get repository metadata',
      requiredPermissions: ['repo']
    };
  }
}

// Export tool instances
export const listRepositories = new ListRepositoriesTool();
export const fetchFile = new FetchFileTool();
export const listFiles = new ListFilesTool();
export const getRepositoryInfo = new GetRepositoryInfoTool();
