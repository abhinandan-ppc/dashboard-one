// Local static previews have no /api routes. Use the service-account server.
// Direct /api/plate-tracker/v1/* calls are the optional loopback gateway API;
// Plate Tracker's deployed data mode uses /api/plate-tracker/ticket and Cloudflare.
function dashboardApiUrl(path) {
  const host = window.location.hostname;
  const isLocalPreview = host === 'localhost' || host === '127.0.0.1' || host === '::1' ||
    window.location.protocol === 'vscode-webview:';
  // Local dev served by jspl-local-api.js on port 8123 — API lives on the same origin.
  if (isLocalPreview && window.location.port === '8123') {
    return path;
  }
  if (isLocalPreview && (path === '/api/plate-tracker/ticket' || path.startsWith('/api/plate-tracker/v1/') || path.startsWith('/api/plate-tracker/local/')) && window.location.port !== '3200') {
    return 'http://127.0.0.1:3200' + path;
  }
  if (isLocalPreview && window.location.port !== '3100') {
    return 'http://127.0.0.1:3100' + path;
  }
  return path;
}
