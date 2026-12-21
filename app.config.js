// Extends app.json. The Firebase file is not in git (the repo is public):
// EAS builds get it from the GOOGLE_SERVICES_JSON file variable, local
// builds use ./google-services.json when present.
const fs = require('fs');

module.exports = ({ config }) => {
  const googleServicesFile =
    process.env.GOOGLE_SERVICES_JSON ??
    (fs.existsSync('./google-services.json') ? './google-services.json' : undefined);

  return {
    ...config,
    android: {
      ...config.android,
      ...(googleServicesFile ? { googleServicesFile } : {}),
    },
  };
};
