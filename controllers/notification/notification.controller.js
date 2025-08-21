const User = require("../../Models/auth/user/user.model");
const { sendNotification, sendAttachNotification } = require("../../service/notification");
const mongoose = require("mongoose");

/**
 * Send notification to a user
 */
const sendNotificationController = async (req, res) => {
    try {
        const { token, message, title = "Superbuzz", data = {} } = req.body;

        if (!token || !message) {
            return res.status(400).json({ 
                status: false,
                msg: "token and message are required" 
            });
        }

        const result = await sendNotification(token, message, title, data);
        console.log("Notification result:", result);
        
        res.status(200).json({
            status: true,
            msg: "Notification sent successfully",
            data: result
        });
    } catch (error) {
        console.error("Error sending notification:", error);
        return res.status(500).json({
            status: false,
            msg: "Failed to send notification",
            error: error.message
        });
    }
};

/**
 * Send notification with attachment data to a user
 */
const sendAttachNotificationController = async (req, res) => {
    try {
        const { token, messageData, title = "Superbuzz" } = req.body;

        if (!token || !messageData) {
            return res.status(400).json({ 
                status: false,
                msg: "token and messageData are required" 
            });
        }

        // Validate required fields in messageData
        if (!messageData._id || !messageData.sender_id || !messageData.name) {
            return res.status(400).json({ 
                status: false,
                msg: "messageData must contain _id, sender_id, and name fields" 
            });
        }

        // Optional fields validation
        if (messageData.videoCall !== undefined && typeof messageData.videoCall !== 'boolean') {
            return res.status(400).json({ 
                status: false,
                msg: "videoCall must be a boolean value" 
            });
        }

        if (messageData.image !== undefined && typeof messageData.image !== 'string') {
            return res.status(400).json({ 
                status: false,
                msg: "image must be a string" 
            });
        }

        const result = await sendAttachNotification(token, messageData, title);
        console.log("Attachment notification result:", result);
        
        res.status(200).json({
            status: true,
            msg: "Attachment notification sent successfully",
            data: result
        });
    } catch (error) {
        console.error("Error sending attachment notification:", error);
        return res.status(500).json({
            status: false,
            msg: "Failed to send attachment notification",
            error: error.message
        });
    }
};

/**
 * Update user's FCM token
 */
const updateFCMToken = async (req, res) => {
    console.log("Updating FCM token");
    try {
        const userId = req.user._id;
        
        if (!req.body.firebaseDeviceToken) {
            return res.status(400).json({
                status: false,
                msg: "firebaseDeviceToken is required"
            });
        }

        const changeData = await User.findOneAndUpdate(
            { _id: new mongoose.Types.ObjectId(userId) },
            {
                firebaseDeviceToken: req.body.firebaseDeviceToken,
                updatedAt: Date.now(),
            },
            { new: true }
        );

        res.status(200).json({
            status: true,
            msg: "FCM token updated successfully",
            data: changeData,
        });
    } catch (error) {
        console.error("Error updating FCM token:", error);
        res.status(500).json({ 
            status: false, 
            msg: "Server Error", 
            error: error.message 
        });
    }
};

module.exports = {
    sendNotificationController,
    sendAttachNotificationController,
    updateFCMToken
}; 