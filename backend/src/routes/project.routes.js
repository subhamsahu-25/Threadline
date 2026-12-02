import { Router } from 'express';
import projectCoreRoutes from './projectCore.routes.js';
import projectSourceRoutes from './projectSources.routes.js';

// Mount order mirrors the original single-file order: project, member,
// knowledge and claim routes first, source/document/audit routes second.
const router = Router();
router.use(projectCoreRoutes);
router.use(projectSourceRoutes);

export default router;
