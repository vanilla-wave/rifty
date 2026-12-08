export default {
  server: { hmr: false },
  optimizeDeps: { noDiscovery: true, include: [] },
  plugins: [
    {
      name: 'issue-247-worker-teardown-fault',
      async buildEnd(error) {
        if (!error) throw new Error('expected the unresolved-import build failure');
        process.stderr.write(`BUILD_REJECTION_BEFORE_WORKER_FAULT:${error.message}\n`);
        setTimeout(() => {
          throw new Error('issue-247-late-worker-teardown-fault');
        }, 0);
        await new Promise((resolve) => setTimeout(resolve, 1_000));
      },
    },
  ],
};
