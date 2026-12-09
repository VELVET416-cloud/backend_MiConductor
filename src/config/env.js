import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../.env") });
dotenv.config();

export const env = {
    PORT: process.env.PORT || 3000,
    MONGO_URI: process.env.MONGO_URI,
    CLIENT_URL: (process.env.CLIENT_URL || "https://web-mi-conductor1.vercel.app").replace(/\/+$/, ""),
    MOBILE_CLIENT_URL: (process.env.MOBILE_CLIENT_URL || process.env.CLIENT_URL || "https://web-mi-conductor1.vercel.app").replace(/\/+$/, ""),

    JWT_SECRET: process.env.JWT_SECRET,
    JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || "8h",

    MAIL_HOST: process.env.MAIL_HOST || "smtp.gmail.com",
    MAIL_PORT: process.env.MAIL_PORT || 587,
    MAIL_USER: process.env.MAIL_USER,
    MAIL_PASSWORD: process.env.MAIL_PASSWORD,
    BREVO_API_KEY: process.env.BREVO_API_KEY,
    BREVO_SENDER_EMAIL: process.env.BREVO_SENDER_EMAIL || process.env.MAIL_USER || "miconductor2025@gmail.com",
    BREVO_SENDER_NAME: process.env.BREVO_SENDER_NAME || "Mi Conductor",
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    RESEND_FROM: process.env.RESEND_FROM || "Mi Conductor <onboarding@resend.dev>",

    CLOUDINARY_CLOUD_NAME: process.env.CLOUDINARY_CLOUD_NAME,
    CLOUDINARY_API_KEY: process.env.CLOUDINARY_API_KEY,
    CLOUDINARY_API_SECRET: process.env.CLOUDINARY_API_SECRET,

    FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID,
    FIREBASE_CLIENT_EMAIL: process.env.FIREBASE_CLIENT_EMAIL,
    FIREBASE_PRIVATE_KEY: process.env.FIREBASE_PRIVATE_KEY,
    FIREBASE_SERVICE_ACCOUNT_PATH: process.env.FIREBASE_SERVICE_ACCOUNT_PATH,
    FIREBASE_SERVICE_ACCOUNT_JSON: process.env.FIREBASE_SERVICE_ACCOUNT_JSON,

    SUPERADMIN_NAME: process.env.SUPERADMIN_NAME,
    SUPERADMIN_LASTNAME: process.env.SUPERADMIN_LASTNAME,
    SUPERADMIN_EMAIL: process.env.SUPERADMIN_EMAIL,
    SUPERADMIN_PASSWORD: process.env.SUPERADMIN_PASSWORD,
    SUPERADMIN_DOCUMENT: process.env.SUPERADMIN_DOCUMENT,
    SUPERADMIN_PHONE: process.env.SUPERADMIN_PHONE
};
