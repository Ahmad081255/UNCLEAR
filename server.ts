import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { getDb, type AppDatabase } from './server/db.ts';
import { getMailerStatus } from './server/mailer.ts';
import { registerApiRoutes } from './server/routes.ts';
import { seedDatabase } from './server/seed.ts';

export async function createApiApp(options: {
  dbPath?: string;
  uploadDir?: string;
  includeDemoData?: boolean;
  demoPassword?: string;
} = {}): Promise<{ app: express.Express; db: AppDatabase }> {
  const db = await getDb(options.dbPath);
  await seedDatabase(db, {
    includeDemoData: options.includeDemoData,
    demoPassword: options.demoPassword,
  });

  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true }));

  registerApiRoutes(app, db, options.uploadDir, {
    disableEmail: Boolean(options.dbPath),
  });

  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[API Error]', err);
    res.status(500).json({ message: 'Internal server error.' });
  });

  return { app, db };
}

async function startServer() {
  const { app } = await createApiApp();
  const port = Number(process.env.PORT || 3000);
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('/{*path}', (_req: Request, res: Response) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build.');
      }
    });
  }

  app.listen(port, '0.0.0.0', () => {
    const mailer = getMailerStatus();
    console.log(`UniClear server listening on http://0.0.0.0:${port}`);
    console.log(`[Mailer] ${mailer.transport}`);
  });
}

const isTestRunner =
  process.env.NODE_ENV === 'test' ||
  process.argv.some((a) => a === '--test' || /(?:^|[\\/])tests[\\/]|\.test\.[cm]?[jt]s$/i.test(a));
if (!isTestRunner) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
