/**
 * Tool Registry and Manifest
 * 
 * Manages tool registration and provides a unified interface for tool execution.
 */

import { logger } from '../../utils/logger.js';
import * as readOnlyTools from './read-only.js';
import * as writeControlledTools from './write-controlled.js';
import * as workflowTools from './workflow.js';

/**
 * Tool Registry Class
 */
export class ToolRegistry {
  constructor() {
    this.tools = new Map();
    this.initializeTools();
  }

  /**
   * Initialize all tools
   */
  initializeTools() {
    // Register read-only tools
    this.registerTool('list_repositories', readOnlyTools.listRepositories);
    this.registerTool('fetch_file', readOnlyTools.fetchFile);
    this.registerTool('list_files', readOnlyTools.listFiles);
    this.registerTool('get_repository_info', readOnlyTools.getRepositoryInfo);

    // Register write-controlled tools
    this.registerTool('create_branch', writeControlledTools.createBranch);
    this.registerTool('create_commit', writeControlledTools.createCommit);
    this.registerTool('batch_create_commits', writeControlledTools.batchCreateCommits);

    // Register workflow tools
    this.registerTool('trigger_workflow', workflowTools.triggerWorkflow);
    this.registerTool('get_workflow_status', workflowTools.getWorkflowStatus);
    this.registerTool('get_workflow_logs', workflowTools.getWorkflowLogs);

    logger.info('Tool registry initialized', {
      toolCount: this.tools.size
    });
  }

  /**
   * Register a tool
   * @param {string} name - Tool name
   * @param {Object} executor - Tool executor
   */
  registerTool(name, executor) {
    this.tools.set(name, {
      name,
      execute: executor.execute.bind(executor),
      metadata: executor.getMetadata ? executor.getMetadata() : {}
    });

    logger.debug('Tool registered', { name });
  }

  /**
   * Get tool executor by name
   * @param {string} name - Tool name
   * @returns {Object|null} Tool executor or null
   */
  getTool(name) {
    return this.tools.get(name) || null;
  }

  /**
   * Get all registered tools
   * @returns {Array} Array of tool metadata
   */
  getAllTools() {
    return Array.from(this.tools.values()).map(tool => tool.metadata);
  }

  /**
   * Get tool executor by method name
   * @param {string} method - MCP method name
   * @returns {Object|null} Tool executor or null
   */
  getToolExecutor(method) {
    const tool = this.tools.get(method);

    if (!tool) {
      return null;
    }

    return {
      execute: tool.execute
    };
  }

  /**
   * Check if tool exists
   * @param {string} name - Tool name
   * @returns {boolean}
   */
  hasTool(name) {
    return this.tools.has(name);
  }
}

// Export singleton instance
export const toolRegistry = new ToolRegistry();

/**
 * Convenience function to get tool executor
 * @param {string} method - MCP method name
 * @returns {Object|null} Tool executor or null
 */
export function getToolExecutor(method) {
  return toolRegistry.getToolExecutor(method);
}

/**
 * Get all tools manifest for MCP protocol
 * @returns {Array} Array of tool definitions
 */
export function getToolsManifest() {
  return toolRegistry.getAllTools();
}
