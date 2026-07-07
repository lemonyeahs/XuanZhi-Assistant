import type { FastifyInstance } from 'fastify';

import type { AppDependencies } from './dependencies.js';
import { registerAdminRoutes } from '../routes/adminRoutes.js';
import { registerAgentRoutes } from '../routes/agentRoutes.js';
import { registerApprovalRoutes } from '../routes/approvalRoutes.js';
import { registerArtifactRoutes } from '../routes/artifactRoutes.js';
import { registerAuthRoutes } from '../routes/authRoutes.js';
import { registerBundleRoutes } from '../routes/bundleRoutes.js';
import { registerEventRoutes } from '../routes/eventRoutes.js';
import { registerDeviceRoutes } from '../routes/deviceRoutes.js';
import { registerExtensionRoutes } from '../routes/extensionRoutes.js';
import { registerFileRoutes } from '../routes/fileRoutes.js';
import { registerGatewayRoutes } from '../routes/gatewayRoutes.js';
import { registerHealthRoutes } from '../routes/healthRoutes.js';
import { registerMessageRoutes } from '../routes/messageRoutes.js';
import { registerOpenClawTaskRoutes } from '../routes/openclawTaskRoutes.js';
import { registerSessionRoutes } from '../routes/sessionRoutes.js';
import { registerSkillRoutes } from '../routes/skillRoutes.js';
import { registerStreamRoutes } from '../routes/streamRoutes.js';
import { registerTaskRoutes } from '../routes/taskRoutes.js';

export function registerRoutes(app: FastifyInstance, dependencies: AppDependencies) {
  registerHealthRoutes(app, dependencies);
  registerAuthRoutes(app, dependencies);
  registerDeviceRoutes(app, dependencies);
  registerAgentRoutes(app, dependencies);
  registerAdminRoutes(app, dependencies);
  registerTaskRoutes(app, dependencies);
  registerMessageRoutes(app, dependencies);
  registerEventRoutes(app, dependencies);
  registerArtifactRoutes(app, dependencies);
  registerOpenClawTaskRoutes(app, dependencies);
  registerFileRoutes(app, dependencies);
  registerApprovalRoutes(app, dependencies);
  registerSessionRoutes(app, dependencies);
  registerSkillRoutes(app, dependencies);
  registerExtensionRoutes(app, dependencies);
  registerBundleRoutes(app, dependencies);
  registerStreamRoutes(app, dependencies);
  registerGatewayRoutes(app);
}
