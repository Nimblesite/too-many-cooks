/// Model -> JSON (snake_case wire format) serializers for the generated types.
/// Models live in models.td ([MODEL-TYPEDIAGRAM]); deserializers are in models-json.ts.

import type { AgentIdentity, AgentPlan, AgentRegistration, DbError, FileLock, LockResult, Message } from "./types.gen.js";

/** Serialize AgentIdentity to a JSON-compatible map. */
export const agentIdentityToJson: (
  agentIdentity: AgentIdentity,
) => Record<string, unknown> = (
  agentIdentity: AgentIdentity,
): Record<string, unknown> => {return {
  agent_name: agentIdentity.agentName,
  registered_at: agentIdentity.registeredAt,
  last_active: agentIdentity.lastActive,
  tags: agentIdentity.tags,
}};

/** Serialize AgentRegistration to a JSON-compatible map. */
export const agentRegistrationToJson: (
  agentRegistration: AgentRegistration,
) => Record<string, unknown> = (
  agentRegistration: AgentRegistration,
): Record<string, unknown> => {return {
  agent_name: agentRegistration.agentName,
  agent_key: agentRegistration.agentKey,
}};

/** Serialize FileLock to a JSON-compatible map. */
export const fileLockToJson: (
  fileLock: FileLock,
) => Record<string, unknown> = (
  fileLock: FileLock,
): Record<string, unknown> => {return {
  file_path: fileLock.filePath,
  agent_name: fileLock.agentName,
  acquired_at: fileLock.acquiredAt,
  expires_at: fileLock.expiresAt,
  ...(fileLock.reason === null ? {} : { reason: fileLock.reason }),
  version: fileLock.version,
}};

/** Serialize LockResult to a JSON-compatible map. */
export const lockResultToJson: (
  lockResult: LockResult,
) => Record<string, unknown> = (
  lockResult: LockResult,
): Record<string, unknown> => {return {
  acquired: lockResult.acquired,
  ...(lockResult.lock === null
    ? {}
    : { lock: fileLockToJson(lockResult.lock) }),
  ...(lockResult.error === null ? {} : { error: lockResult.error }),
}};

/** Serialize Message to a JSON-compatible map. */
export const messageToJson: (message: Message) => Record<string, unknown> = (message: Message): Record<string, unknown> => {return {
  id: message.id,
  from_agent: message.fromAgent,
  to_agent: message.toAgent,
  content: message.content,
  created_at: message.createdAt,
  ...(message.readAt === null ? {} : { read_at: message.readAt }),
  is_public: message.isPublic,
  ...(message.toTag === null ? {} : { to_tag: message.toTag }),
}};

/** Serialize AgentPlan to a JSON-compatible map. */
export const agentPlanToJson: (
  agentPlan: AgentPlan,
) => Record<string, unknown> = (
  agentPlan: AgentPlan,
): Record<string, unknown> => {return {
  agent_name: agentPlan.agentName,
  goal: agentPlan.goal,
  current_task: agentPlan.currentTask,
  updated_at: agentPlan.updatedAt,
}};

/** Serialize DbError to a JSON-compatible map. */
export const dbErrorToJson: (dbError: DbError) => Record<string, unknown> = (dbError: DbError): Record<string, unknown> => {return {
  code: dbError.code,
  message: dbError.message,
}};
