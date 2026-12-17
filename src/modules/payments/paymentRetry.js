// Runs the re-query job on a timer. The schedule lives in the database,
// so it survives an application restart.
function startRetryJob(service, { intervalMs = 15000, logger = console } = {}) {
  let running = false;

  const timer = setInterval(async () => {
    if (running) {
      return;
    }
    running = true;
    try {
      await service.processDue();
    } catch (error) {
      logger.error(`Retry job failed: ${error.message}`);
    } finally {
      running = false;
    }
  }, intervalMs);

  timer.unref();
  return () => clearInterval(timer);
}

module.exports = startRetryJob;