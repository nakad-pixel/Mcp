/**
 * Workflow Tools
 * 
 * Tools for GitHub Actions workflow operations including:
 * - Trigger workflows
 * - Get workflow status
 * - Get workflow logs
 */

import { logger } from '../../utils/logger.js';
import { retryHandler } from '../../utils/retry-handler.js';

/**
 * Trigger Workflow Tool
 */
export class TriggerWorkflowTool {
  async execute(params, env, ctx, correlationId) {
    logger.info('Executing trigger_workflow', { correlationId, params });

    const { owner, repo, workflowId, ref = 'main', inputs } = params;

    // Build workflow dispatch URL
    const url = `https://api.github.com/repos/${owner}/${repo}/actions/workflows/${workflowId}/dispatches`;

    const dispatchPayload = {
      ref
    };

    if (inputs) {
      dispatchPayload.inputs = inputs;
    }

    // Trigger workflow
    const response = await retryHandler.execute(
      () => fetch(url, {
        method: 'POST',
        headers: {
          'Authorization': `token ${env.GITHUB_TOKEN}`,
          'User-Agent': 'github-mcp-control-plane',
          'Accept': 'application/vnd.github.v3+json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(dispatchPayload)
      }),
      { correlationId, operation: 'trigger_workflow' }
    );

    if (!response.ok) {
      if (response.status === 404) {
        throw new Error('Workflow not found');
      }

      if (response.status === 422) {
        const error = await response.json();
        throw new Error(`Workflow dispatch failed: ${error.message}`);
      }

      throw new Error(`Failed to trigger workflow: ${response.status} ${response.statusText}`);
    }

    // Workflow dispatch is asynchronous, get the most recent run
    // Wait a moment for the run to be created
    await new Promise(resolve => setTimeout(resolve, 1000));

    const runsResponse = await retryHandler.execute(
      () => fetch(
        `https://api.github.com/repos/${owner}/${repo}/actions/workflows/${workflowId}/runs?per_page=1`,
        {
          headers: {
            'Authorization': `token ${env.GITHUB_TOKEN}`,
            'User-Agent': 'github-mcp-control-plane',
            'Accept': 'application/vnd.github.v3+json'
          }
        }
      ),
      { correlationId, operation: 'get_workflow_runs' }
    );

    if (!runsResponse.ok) {
      logger.warn('Failed to fetch workflow run info', {
        correlationId,
        status: runsResponse.status
      });

      // Return basic success even if we can't get run info
      return {
        success: true,
        workflowId,
        ref,
        message: 'Workflow triggered successfully'
      };
    }

    const runsData = await runsResponse.json();
    const run = runsData.workflow_runs?.[0];

    logger.info('Trigger workflow successful', {
      correlationId,
      owner,
      repo,
      workflowId,
      runId: run?.id
    });

    return {
      success: true,
      workflowId,
      ref,
      runId: run?.id,
      runNumber: run?.run_number,
      status: run?.status,
      conclusion: run?.conclusion,
      url: run?.html_url
    };
  }

  getMetadata() {
    return {
      name: 'trigger_workflow',
      category: 'workflow',
      description: 'Trigger a GitHub Actions workflow',
      requiredPermissions: ['repo', 'workflow']
    };
  }
}

/**
 * Get Workflow Status Tool
 */
export class GetWorkflowStatusTool {
  async execute(params, env, ctx, correlationId) {
    logger.info('Executing get_workflow_status', { correlationId, params });

    const { owner, repo, runId } = params;

    if (!runId) {
      throw new Error('Run ID is required');
    }

    const response = await retryHandler.execute(
      () => fetch(
        `https://api.github.com/repos/${owner}/${repo}/actions/runs/${runId}`,
        {
          headers: {
            'Authorization': `token ${env.GITHUB_TOKEN}`,
            'User-Agent': 'github-mcp-control-plane',
            'Accept': 'application/vnd.github.v3+json'
          }
        }
      ),
      { correlationId, operation: 'get_workflow_status' }
    );

    if (!response.ok) {
      if (response.status === 404) {
        throw new Error('Workflow run not found');
      }
      throw new Error(`Failed to get workflow status: ${response.status} ${response.statusText}`);
    }

    const run = await response.json();

    logger.info('Get workflow status successful', {
      correlationId,
      owner,
      repo,
      runId,
      status: run.status,
      conclusion: run.conclusion
    });

    return {
      id: run.id,
      runNumber: run.run_number,
      name: run.name,
      status: run.status,
      conclusion: run.conclusion,
      workflowId: run.workflow_id,
      url: run.html_url,
      createdAt: run.created_at,
      updatedAt: run.updated_at,
      startedAt: run.run_started_at,
      completedAt: run.updated_at,
      event: run.event,
      actor: {
        login: run.actor.login,
        type: run.actor.type
      },
      headBranch: run.head_branch,
      headSha: run.head_sha,
      repository: {
        name: run.repository.name,
        fullName: run.repository.full_name
      }
    };
  }

  getMetadata() {
    return {
      name: 'get_workflow_status',
      category: 'workflow',
      description: 'Get the status of a workflow run',
      requiredPermissions: ['repo']
    };
  }
}

/**
 * Get Workflow Logs Tool
 */
export class GetWorkflowLogsTool {
  async execute(params, env, ctx, correlationId) {
    logger.info('Executing get_workflow_logs', { correlationId, params });

    const { owner, repo, runId } = params;

    if (!runId) {
      throw new Error('Run ID is required');
    }

    const response = await retryHandler.execute(
      () => fetch(
        `https://api.github.com/repos/${owner}/${repo}/actions/runs/${runId}/logs`,
        {
          headers: {
            'Authorization': `token ${env.GITHUB_TOKEN}`,
            'User-Agent': 'github-mcp-control-plane',
            'Accept': 'application/vnd.github.v3+json'
          }
        }
      ),
      { correlationId, operation: 'get_workflow_logs' }
    );

    if (!response.ok) {
      if (response.status === 404) {
        throw new Error('Workflow run not found or logs not available');
      }

      if (response.status === 410) {
        throw new Error('Workflow logs have expired');
      }

      throw new Error(`Failed to get workflow logs: ${response.status} ${response.statusText}`);
    }

    // Logs are returned as a zip file
    const logs = await response.blob();
    
    // For now, return basic info
    // In production, you might want to:
    // 1. Extract the zip file
    // 2. Parse individual log files
    // 3. Return structured logs

    logger.info('Get workflow logs successful', {
      correlationId,
      owner,
      repo,
      runId,
      size: logs.size
    });

    return {
      runId,
      size: logs.size,
      type: logs.type,
      message: 'Logs are available as a zip file',
      url: `https://api.github.com/repos/${owner}/${repo}/actions/runs/${runId}/logs`
    };
  }

  getMetadata() {
    return {
      name: 'get_workflow_logs',
      category: 'workflow',
      description: 'Get logs from a workflow run',
      requiredPermissions: ['repo']
    };
  }
}

// Export tool instances
export const triggerWorkflow = new TriggerWorkflowTool();
export const getWorkflowStatus = new GetWorkflowStatusTool();
export const getWorkflowLogs = new GetWorkflowLogsTool();
