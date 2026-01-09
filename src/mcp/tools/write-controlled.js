/**
 * Write-Controlled Tools
 * 
 * Tools for controlled write operations including:
 * - Create branches
 * - Create commits
 * - Batch create commits (100+ files)
 */

import { logger } from '../../utils/logger.js';
import { retryHandler } from '../../utils/retry-handler.js';
import { gitOperations } from '../../execution/git-operations.js';
import { batchProcessor } from '../../execution/batch-processor.js';
import { rollbackHandler } from '../../execution/rollback-handler.js';

/**
 * Create Branch Tool
 */
export class CreateBranchTool {
  async execute(params, env, ctx, correlationId) {
    logger.info('Executing create_branch', { correlationId, params });

    const { owner, repo, branch, fromBranch } = params;

    // Get reference SHA for the source branch
    const fromRef = fromBranch || 'main';
    const refData = await retryHandler.execute(
      () => fetch(`https://api.github.com/repos/${owner}/${repo}/git/refs/heads/${fromRef}`, {
        headers: {
          'Authorization': `token ${env.GITHUB_TOKEN}`,
          'User-Agent': 'github-mcp-control-plane',
          'Accept': 'application/vnd.github.v3+json'
        }
      }),
      { correlationId, operation: 'get_ref' }
    );

    if (!refData.ok) {
      throw new Error(`Source branch '${fromRef}' not found: ${refData.status}`);
    }

    const refInfo = await refData.json();
    const sha = refInfo.object.sha;

    // Create new branch
    const createResponse = await retryHandler.execute(
      () => fetch(`https://api.github.com/repos/${owner}/${repo}/git/refs`, {
        method: 'POST',
        headers: {
          'Authorization': `token ${env.GITHUB_TOKEN}`,
          'User-Agent': 'github-mcp-control-plane',
          'Accept': 'application/vnd.github.v3+json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          ref: `refs/heads/${branch}`,
          sha
        })
      }),
      { correlationId, operation: 'create_branch' }
    );

    if (!createResponse.ok) {
      const error = await createResponse.json();
      
      if (createResponse.status === 422 && error.message && error.message.includes('already exists')) {
        throw new Error(`Branch '${branch}' already exists`);
      }
      
      throw new Error(`Failed to create branch: ${createResponse.status} ${error.message}`);
    }

    const branchData = await createResponse.json();

    logger.info('Create branch successful', {
      correlationId,
      owner,
      repo,
      branch,
      sha
    });

    return {
      branch,
      ref: branchData.ref,
      sha: branchData.object.sha,
      url: branchData.object.url
    };
  }

  getMetadata() {
    return {
      name: 'create_branch',
      category: 'write-controlled',
      description: 'Create a new branch from an existing branch',
      requiredPermissions: ['repo', 'write:org']
    };
  }
}

/**
 * Create Commit Tool
 */
export class CreateCommitTool {
  async execute(params, env, ctx, correlationId) {
    logger.info('Executing create_commit', { correlationId, params });

    const { owner, repo, branch, files, message } = params;

    if (!files || files.length === 0) {
      throw new Error('No files provided for commit');
    }

    if (!message) {
      throw new Error('Commit message is required');
    }

    // Get current branch SHA
    const branchResponse = await retryHandler.execute(
      () => fetch(`https://api.github.com/repos/${owner}/${repo}/git/refs/heads/${branch}`, {
        headers: {
          'Authorization': `token ${env.GITHUB_TOKEN}`,
          'User-Agent': 'github-mcp-control-plane',
          'Accept': 'application/vnd.github.v3+json'
        }
      }),
      { correlationId, operation: 'get_branch' }
    );

    if (!branchResponse.ok) {
      throw new Error(`Branch '${branch}' not found: ${branchResponse.status}`);
    }

    const branchData = await branchResponse.json();
    const parentSha = branchData.object.sha;

    // Create tree with file changes
    const treeResponse = await retryHandler.execute(
      () => fetch(`https://api.github.com/repos/${owner}/${repo}/git/trees`, {
        method: 'POST',
        headers: {
          'Authorization': `token ${env.GITHUB_TOKEN}`,
          'User-Agent': 'github-mcp-control-plane',
          'Accept': 'application/vnd.github.v3+json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          base_tree: parentSha,
          tree: files.map(file => ({
            path: file.path,
            mode: '100644',
            type: 'blob',
            content: file.content
          }))
        })
      }),
      { correlationId, operation: 'create_tree' }
    );

    if (!treeResponse.ok) {
      const error = await treeResponse.json();
      throw new Error(`Failed to create tree: ${treeResponse.status} ${error.message}`);
    }

    const treeData = await treeResponse.json();

    // Create commit
    const commitResponse = await retryHandler.execute(
      () => fetch(`https://api.github.com/repos/${owner}/${repo}/git/commits`, {
        method: 'POST',
        headers: {
          'Authorization': `token ${env.GITHUB_TOKEN}`,
          'User-Agent': 'github-mcp-control-plane',
          'Accept': 'application/vnd.github.v3+json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          message,
          tree: treeData.sha,
          parents: [parentSha]
        })
      }),
      { correlationId, operation: 'create_commit' }
    );

    if (!commitResponse.ok) {
      const error = await commitResponse.json();
      throw new Error(`Failed to create commit: ${commitResponse.status} ${error.message}`);
    }

    const commitData = await commitResponse.json();

    // Update branch reference
    const updateResponse = await retryHandler.execute(
      () => fetch(`https://api.github.com/repos/${owner}/${repo}/git/refs/heads/${branch}`, {
        method: 'PATCH',
        headers: {
          'Authorization': `token ${env.GITHUB_TOKEN}`,
          'User-Agent': 'github-mcp-control-plane',
          'Accept': 'application/vnd.github.v3+json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          sha: commitData.sha,
          force: false
        })
      }),
      { correlationId, operation: 'update_branch' }
    );

    if (!updateResponse.ok) {
      // Rollback: delete the commit we created
      logger.warn('Failed to update branch, attempting rollback', {
        correlationId,
        sha: commitData.sha
      });

      try {
        await rollbackHandler.rollbackCommit(env.GITHUB_TOKEN, owner, repo, branch, parentSha);
      } catch (rollbackError) {
        logger.error('Rollback failed', {
          correlationId,
          error: rollbackError.message
        });
      }

      const error = await updateResponse.json();
      throw new Error(`Failed to update branch: ${updateResponse.status} ${error.message}`);
    }

    logger.info('Create commit successful', {
      correlationId,
      owner,
      repo,
      branch,
      commitSha: commitData.sha
    });

    return {
      sha: commitData.sha,
      message: commitData.message,
      tree: commitData.tree.sha,
      parent: parentSha,
      url: commitData.html_url
    };
  }

  getMetadata() {
    return {
      name: 'create_commit',
      category: 'write-controlled',
      description: 'Create a commit with file changes',
      requiredPermissions: ['repo', 'write:org']
    };
  }
}

/**
 * Batch Create Commits Tool
 */
export class BatchCreateCommitsTool {
  async execute(params, env, ctx, correlationId) {
    logger.info('Executing batch_create_commits', { correlationId, params });

    const { owner, repo, branch, files, message, batchSize = 50 } = params;

    if (!files || files.length === 0) {
      throw new Error('No files provided for batch commit');
    }

    if (!message) {
      throw new Error('Commit message is required');
    }

    const totalFiles = files.length;

    if (totalFiles > 100) {
      logger.warn('Large batch operation', {
        correlationId,
        fileCount: totalFiles
      });
    }

    // Process files in batches
    const batches = [];
    for (let i = 0; i < files.length; i += batchSize) {
      batches.push(files.slice(i, i + batchSize));
    }

    logger.info('Processing in batches', {
      correlationId,
      totalBatches: batches.length,
      totalFiles
    });

    // Execute batch processing
    const result = await batchProcessor.process(
      {
        owner,
        repo,
        branch,
        batches,
        message
      },
      env,
      correlationId
    );

    logger.info('Batch create commits successful', {
      correlationId,
      totalBatches: result.totalBatches,
      successfulBatches: result.successfulBatches,
      failedBatches: result.failedBatches,
      totalFiles: result.totalFiles
    });

    return result;
  }

  getMetadata() {
    return {
      name: 'batch_create_commits',
      category: 'write-controlled',
      description: 'Create commits with 100+ files in batches',
      requiredPermissions: ['repo', 'write:org']
    };
  }
}

// Export tool instances
export const createBranch = new CreateBranchTool();
export const createCommit = new CreateCommitTool();
export const batchCreateCommits = new BatchCreateCommitsTool();
