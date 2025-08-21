// service/notification.js
const admin = require("firebase-admin");
const fetch = require("node-fetch");
// const { GoogleAuth } = require("google-auth-library");
const path = require("path");
const serviceAccount = require("./superbuzz-d83bb-firebase-adminsdk-fbsvc-c7c86c58e0.json");

// Get the PROJECT_ID from environment variables
const PROJECT_ID = process.env.PROJECT_ID || "superbuzz-d83bb";

// Initialize Firebase Admin SDK if not already initialized
if (!admin.apps.length) {
  try {
    admin.initializeApp({
      credential: admin.credential.cert(serviceAccount),
      databaseURL: "https://superbuzz-d83bb-default-rtdb.firebaseio.com" // Add Realtime Database URL
    });
    console.log("Firebase Admin SDK initialized successfully");
  } catch (error) {
    console.error("Firebase Admin SDK initialization error:", error);
  }
}

/**
 * Fetch OAuth 2.0 token scoped to FCM using Google Auth JWT approach
 * @returns {Promise<Object>} - Complete token object with access_token and other properties
 */
async function getFcmAccessToken() {
  try {
    const { google } = require('googleapis');
    
    // Use the existing service account credentials
    const jwtClient = new google.auth.JWT(
      serviceAccount.client_email,
      null,
      serviceAccount.private_key,
      ['https://www.googleapis.com/auth/firebase.messaging']
    );
    
    // Get the complete tokens object
    const tokens = await jwtClient.authorize();
    
    // Log the token for debugging
    console.log("OAuth token obtained successfully");
    
    // Return the complete tokens object instead of just the access_token
    return tokens;
  } catch (error) {
    console.error("Error obtaining FCM access token:", error);
    throw new Error("Failed to obtain FCM access token: " + error.message);
  }
}

// async function sendHttpV1Message(token, payload) {
//     try {
//         const accessToken = await getFcmAccessToken();
//         const url = `https://fcm.googleapis.com/v1/projects/${PROJECT_ID}/messages:send`;
//         const body = JSON.stringify({ message: { token, ...payload } });

//         const res = await fetch(url, {
//             method: 'POST',
//             headers: {
//                 'Authorization': `Bearer ${accessToken}`,
//                 'Content-Type': 'application/json'
//             },
//             body
//         });

//         if (!res.ok) {
//             const err = await res.json();
//             throw new Error(`FCM error ${res.status}: ${err.error?.message || JSON.stringify(err)}`);
//         }

//         const result = await res.json();
//         console.log("FCM result:", result);
//         return result;
//     } catch (error) {
//         console.error("Error sending HTTP v1 message:", error);
//         return {
//             success: false,
//             error: error.message
//         };
//     }
// }

async function sendHttpV1Message(token, payload) {
  try {
    const tokenObj = await getFcmAccessToken();
    const accessToken = tokenObj.access_token;
    
    const url = `https://fcm.googleapis.com/v1/projects/${PROJECT_ID}/messages:send`;
    const body = JSON.stringify({ message: { token, ...payload } });

    // 1. Build headers object
    const headers = {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    };

    // 2. Log the Authorization header
    console.log("Request Authorization header:", headers["Authorization"], "-------------");
    //    → Should print: "Bearer ya29.ElqKBGN2Ri_…"

    // 3. Send the request
    const res = await fetch(url, {
      method: "POST",
      headers,
      body,
    });

    // (You can also inspect other headers here via res.headers.get)

    const json = await res.json();
    if (!res.ok) {
      throw new Error(
        `FCM error ${res.status}: ${
          json.error?.message || JSON.stringify(json)
        }`
      );
    }

    // Include both the FCM response and the complete token object in the response
    return { 
      success: true, 
      fcmResponse: json,
      token: token, // Include the device token
      accessToken: tokenObj // Include the complete OAuth token object
    };
  } catch (error) {
    console.error("Error sending HTTP v1 message:", error);
    return { success: false, error: error.message };
  }
}

async function sendHttpV1Multicast(tokens, payload) {
  try {
    if (!tokens || tokens.length === 0) {
      throw new Error("No valid tokens provided");
    }

    // Get the complete token object once for all requests
    const tokenObj = await getFcmAccessToken();
    const accessToken = tokenObj.access_token;

    // FCM HTTP v1 API doesn't support multicast directly,
    // so we need to send individual messages for each token
    const promises = tokens.map((token) => {
      // Use the URL and headers directly here instead of calling sendHttpV1Message
      // to avoid making multiple token requests
      const url = `https://fcm.googleapis.com/v1/projects/${PROJECT_ID}/messages:send`;
      const body = JSON.stringify({ message: { token, ...payload } });
      
      return fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body,
      }).then(async (res) => {
        const json = await res.json();
        if (!res.ok) {
          throw new Error(
            `FCM error ${res.status}: ${
              json.error?.message || JSON.stringify(json)
            }`
          );
        }
        return { success: true, fcmResponse: json, token };
      });
    });
    
    const responses = await Promise.allSettled(promises);

    // Process responses
    const results = {
      success: true,
      successCount: 0,
      failureCount: 0,
      responses: [],
      accessToken: tokenObj // Include the complete token object in the overall response
    };

    responses.forEach((response, index) => {
      if (response.status === "fulfilled" && response.value.success !== false) {
        results.successCount++;
        results.responses.push({
          messageId: response.value.fcmResponse?.name,
          token: tokens[index],
          success: true,
        });
      } else {
        results.failureCount++;
        results.responses.push({
          token: tokens[index],
          success: false,
          error:
            response.value?.error ||
            response.reason?.message ||
            "Unknown error",
        });
      }
    });

    if (results.failureCount > 0 && results.successCount === 0) {
      results.success = false;
    }

    return results;
  } catch (error) {
    console.error("Error sending HTTP v1 multicast:", error);
    return {
      success: false,
      error: error.message,
    };
  }
}

/**
 * Send notification to a single device or multiple devices
 * @param {string|string[]} fcmToken - Single FCM token or array of tokens
 * @param {string} messageBody - Notification message body
 * @param {string} title - Notification title (default: "Superbuzz")
 * @param {Object} data - Additional data payload for the notification
 * @returns {Promise} - Firebase messaging response
 */
async function sendNotification(
  fcmToken,
  messageBody,
  title = "Superbuzz",
  data = {}
) {
  console.log("Sending notification to:", fcmToken);

  const payload = {
    notification: {
      title: title,
      body: messageBody,
    },
    data: data,
  };

  if (Array.isArray(fcmToken)) {
    return sendHttpV1Multicast(fcmToken, payload);
  }

  return sendHttpV1Message(fcmToken, payload);
}

/**
 * Send notification with attachment data to a single device or multiple devices
 * @param {string|string[]} fcmToken - Single FCM token or array of tokens
 * @param {Object} messageData - Object containing _id, sender_id, name, videoCall, and image
 * @param {string} title - Notification title (default: "Superbuzz")
 * @returns {Promise} - Firebase messaging response
 */
const sendAttachNotification = async (
  fcmToken,
  messageData,
  title = "Superbuzz"
) => {
  console.log("Sending attachment notification to:", fcmToken);

  // Validate required fields in messageData
  if (
    !messageData ||
    !messageData._id ||
    !messageData.sender_id ||
    !messageData.name
  ) {
    console.error("Missing required fields in messageData");
    return {
      success: false,
      error: "Missing required fields in messageData",
    };
  }

  // Create data payload from messageData - convert all values to strings for FCM
  const data = {
    _id: messageData._id.toString(),
    sender_id: messageData.sender_id.toString(),
    name: messageData.name,
    videoCall: messageData.videoCall ? "true" : "false",
    image: messageData.image || "",
  };

  // Create message body from name
  const messageBody = `New message from ${messageData.name}`;

  // Use the HTTP v1 API for sending the notification
  const payload = {
    notification: {
      title: title,
      body: messageBody,
    },
    data: data,
  };

  if (Array.isArray(fcmToken)) {
    return sendHttpV1Multicast(fcmToken, payload);
  }

  return sendHttpV1Message(fcmToken, payload);
};

/**
 * Send notification to a topic
 * @param {string} topic - Topic name
 * @param {string} messageBody - Notification message body
 * @param {string} title - Notification title (default: "Superbuzz")
 * @param {Object} data - Additional data payload for the notification
 * @returns {Promise} - Firebase messaging response
 */
const sendTopicNotification = async (
  topic,
  messageBody,
  title = "Superbuzz",
  data = {}
) => {
  try {
    if (!topic) {
      return {
        success: false,
        error: "No topic provided",
      };
    }

    // Convert the topic to properly formatted string
    // Topics in FCM must be prefixed with "/topics/"
    const formattedTopic = topic.startsWith("/topics/")
      ? topic
      : `/topics/${topic}`;

    // Get the complete token object
    const tokenObj = await getFcmAccessToken();
    const accessToken = tokenObj.access_token;
    
    const url = `https://fcm.googleapis.com/v1/projects/${PROJECT_ID}/messages:send`;

    const message = {
      topic: formattedTopic,
      notification: {
        title: title,
        body: messageBody,
      },
      data: data,
    };

    const body = JSON.stringify({ message });

    console.log(`Sending notification to topic: ${topic}`);

    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body,
    });

    if (!res.ok) {
      const err = await res.json();
      throw new Error(
        `FCM topic error ${res.status}: ${
          err.error?.message || JSON.stringify(err)
        }`
      );
    }

    const response = await res.json();
    return {
      success: true,
      messageId: response.name,
      topic: formattedTopic,
      accessToken: tokenObj // Include the complete token object in the response
    };
  } catch (error) {
    console.error(`Error sending notification to topic ${topic}:`, error);
    return {
      success: false,
      error: error.message,
    };
  }
};

module.exports = {
  sendNotification,
  sendTopicNotification,
  sendAttachNotification,
  getFcmAccessToken,
};
