// PUBLIC — mounted before the session and auth middleware. Read-only, and only
// ever sends playerView() (see src/lib/battle-view.js).
const express = require('express');
const path = require('path');
const hub = require('../battle-hub');

const router = express.Router();

router.get('/js/battle-rules.js', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'lib', 'battle-rules.js'));
});
router.get('/', (req, res) => res.render('battle/table', { title: 'Speltafel', layout: false }));
router.get('/table/events', hub.subscribe('player'));

module.exports = router;
