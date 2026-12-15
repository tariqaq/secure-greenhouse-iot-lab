const fs = require('fs');

module.exports = {
  flowFile: 'flows.json',
  credentialSecret: process.env.NODE_RED_CREDENTIAL_SECRET,
  functionGlobalContext: {
    fs
  },
  adminAuth: {
    type: 'credentials',
    users: [
      {
        username: process.env.NODE_RED_ADMIN_USER,
        password: process.env.NODE_RED_ADMIN_HASH,
        permissions: '*'
      }
    ]
  }
};
