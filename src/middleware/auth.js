// Single seam for auth. The site has a public player page, so this fails
// closed: only an explicit AUTH_ENABLED=false opens the DM side, and never in
// production.
function authIsOff() {
  return process.env.AUTH_ENABLED === 'false' && process.env.NODE_ENV !== 'production';
}

function auth(req, res, next) {
  if (authIsOff() || req.session.isAuthenticated) return next();

  // fetch()/EventSource calls get a clear answer instead of the login page.
  if (/\/api\//.test(req.path)) return res.status(401).json({ error: 'Not logged in' });

  const basePath = process.env.BASE_PATH || '';
  if (req.method === 'GET') req.session.returnTo = req.originalUrl;
  return res.redirect(`${basePath}/login`);
}

module.exports = auth;
