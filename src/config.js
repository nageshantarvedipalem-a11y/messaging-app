// Backend address. Set REACT_APP_API_URL at build time (see .env.production).
export const API_URL = (process.env.REACT_APP_API_URL || "http://localhost:5000").replace(/\/$/, "");
export const APP_NAME = "Messaging App";
