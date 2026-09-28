'use strict';

require('dotenv').config({ path: require('path').join(__dirname, '.env') });

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET || !JWT_SECRET.trim()) {
  throw new Error('JWT_SECRET es obligatorio; configura backend/.env o el entorno.');
}

module.exports = { JWT_SECRET };
