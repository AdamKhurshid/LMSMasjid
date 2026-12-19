// Publishes dist/ to the gh-pages branch.
// The gh-pages cache is kept in the OS temp folder because the default location
// (node_modules/.cache) is nested so deep that cloned file paths exceed Windows'
// 260-character limit and the clone fails.
const os = require('os');
const ghpages = require('gh-pages');

process.env.CACHE_DIR = os.tmpdir();
ghpages.clean();

ghpages.publish(
  'dist',
  { branch: 'gh-pages', history: false, nojekyll: true },
  (err) => {
    if (err) {
      console.error(err);
      process.exit(1);
    }
    console.log('Published to gh-pages');
  }
);
