module.exports = {
  apps: [
    {
      name: "sigistry-mcp",
      script: "src/index.js",
      // Keeps memory near 140 MB, also while the search index is rebuilt after a
      // catalog change. Without it Node lets garbage pile up to about 250 MB.
      node_args: "--max-old-space-size=160 --max-semi-space-size=4",
      cwd: __dirname,
      instances: 1,
      exec_mode: "fork",
      watch: false,
      env: {
        NODE_ENV: "production",
        PORT: "8787",
      },
      error_file: "/var/log/pm2-sigistry-mcp-error.log",
      out_file: "/var/log/pm2-sigistry-mcp-out.log",
      time: true,
      max_memory_restart: "256M",
      merge_logs: true,
      log_date_format: "YYYY-MM-DD HH:mm Z",
      restart_delay: 3000,
      min_uptime: 10000,
    },
  ],
};
