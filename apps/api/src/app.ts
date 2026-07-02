import Fastify from 'fastify';

import { createAppDependencies, type AppDependencyOptions } from './app/dependencies.js';
import { registerRoutes } from './app/registerRoutes.js';
import type { AppConfig } from './config/env.js';
import { registerCors } from './http/cors.js';

export function buildApp(config?: AppConfig, options?: AppDependencyOptions) {
  const app = Fastify({
    bodyLimit: 40 * 1024 * 1024,
    logger: false,
  });
  const dependencies = createAppDependencies(config, options);

  registerCors(app, config?.cors.origin);
  registerRoutes(app, dependencies);

  return app;
}
