import assistantExtension from './assistant.mjs';
import workerExtension from './worker.mjs';
export { registerSessionCoordinator } from './session-coordinator.mjs';

export default function coordinatorExtension(pi) {
  return process.env.PI_REMOTE_COORDINATOR_ROLE === 'assistant' ? assistantExtension(pi) : workerExtension(pi);
}
