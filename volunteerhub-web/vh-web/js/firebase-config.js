/*
 * firebase-config.js
 * The published site uses this Firebase project for authentication and shared records.
 * If the connection is unavailable, hosted sign-in waits for it to recover.
 * These values are safe to publish: they identify your project, and firestore.rules
 * decides who can read or change data. See SETUP-FIREBASE.md for the steps.
 */
window.FIREBASE_CONFIG = {
  apiKey: "AIzaSyBGqCDf2qL0o924-JJvmLot0OtS60zWCac",
  authDomain: "volunteerhub-12975.firebaseapp.com",
  projectId: "volunteerhub-12975",
  storageBucket: "volunteerhub-12975.firebasestorage.app",
  messagingSenderId: "1095597784809",
  appId: "1:1095597784809:web:587e9813ad4381a703ba78",
};

// Required for production Functions. Public reCAPTCHA Enterprise site key only.
// Keep empty until an owner registers the website in Firebase App Check.
window.FIREBASE_APP_CHECK_SITE_KEY = "";

// Reserved for club branding. A future picker must re-encode images before upload.
// storage.rules controls reads, ownership, size and declared content type.
window.VOLUNTEERHUB_STORAGE = Object.freeze({
  bucket:window.FIREBASE_CONFIG.storageBucket,
  logoType:"image/webp",
  logoMaxBytes:256 * 1024,
  logoPath(clubId){
    if (!Number.isSafeInteger(clubId) || clubId < 1) throw new TypeError("Invalid club ID");
    return "clubs/" + clubId + "/logo.webp";
  },
});
