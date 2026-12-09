/**
 * API Key Authentication Middleware
 *
 * Validates requests to sensitive endpoints by checking for a valid API key.
 * The key can be provided via:
 *   - HTTP header: `x-api-key: <key>`
 *   - Query parameter: `?api_key=<key>`
 *
 * The expected key is read from the `BOAT_API_KEY` environment variable.
 * If `BOAT_API_KEY` is not configured, the server is considered misconfigured
 * and returns 500 to force the operator to set it.
 */

module.exports = function requireApiKey() {
  return (req, res, next) => {
    const apiKey = req.headers['x-api-key'] || req.query.api_key;
    const expected = process.env.BOAT_API_KEY;

    if (!expected) {
      console.error(
        'Security: BOAT_API_KEY is not configured. API key authentication is required but missing.'
      );
      return res.status(500).json({ error: 'Server misconfiguration: API key not set' });
    }

    if (!apiKey || apiKey !== expected) {
      return res.status(401).json({ error: 'Unauthorized: Invalid or missing API key' });
    }

    next();
  };
};
