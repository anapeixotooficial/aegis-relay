import { createAegisRuntime } from './app.js';

async function main() {
  const runtime = await createAegisRuntime();
  await runtime.server.listen({
    port: runtime.config.PORT,
    host: runtime.config.HOST,
  });

  runtime.logger.info(
    {
      port: runtime.config.PORT,
      preset: runtime.preset.name,
      dbDriver: runtime.config.DB_DRIVER,
      llmProvider: runtime.config.LLM_PROVIDER,
      mode: runtime.engine.getOperationalMode(),
    },
    'Aegis Relay server started',
  );

  const shutdown = async () => {
    runtime.logger.info('Shutting down Aegis Relay...');
    await runtime.close();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
