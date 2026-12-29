// Cloudflare Workers configuration for Nocturne Lyric Studio (Workers Static Assets + D1 Cloud Sync)
export default {
  name: 'nocturne-studio',
  main: 'worker/index.mjs',
  compatibility_date: '2026-12-25',
  assets: {
    directory: 'dist',
    binding: 'ASSETS',
    not_found_handling: 'single-page-application',
    run_worker_first: ['/api/*'],
  },
  d1_databases: [
    {
      binding: 'DB',
      database_name: 'nocturne-studio-db',
      database_id: 'e83040a8-08e3-4deb-8713-fb9113ca61ed',
    },
  ],
  observability: {
    enabled: true,
    logs: {
      enabled: true,
      invocation_logs: true,
    },
    traces: {
      enabled: true,
    },
  },
};
