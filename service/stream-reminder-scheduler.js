/**
 * Stream Reminder Scheduler - Hybrid Approach
 * Syncs MongoDB stream data to Firebase Realtime Database for reminder notifications
 * Sends push notifications to followers when streams are about to start
 */

const admin = require("firebase-admin");
const cron = require("node-cron");
const Stream = require("../Models/stream/stream.model");
const User = require("../Models/auth/user/user.model");
const Following = require("../Models/auth/user/following.model");
const { sendNotification } = require("./notification");

class StreamReminderScheduler {
    constructor() {
        this.isRunning = false;
        this.cronJob = null;
        this.cleanupJob = null;
        this.processedReminders = new Set(); // Track sent reminders to avoid duplicates
    }

    /**
     * Start the stream reminder scheduler
     * Only runs on the first server instance to prevent duplicates
     */
    start() {
        if (this.isRunning) {
            console.log("🔔 Stream reminder scheduler is already running");
            return;
        }

        // Only run on server instance with port 3946 (server1) to prevent duplicates
        const currentPort = process.env.PORT || 3946;
        if (currentPort != 3946) {
            console.log(`⏭️ Skipping stream reminder scheduler on port ${currentPort} (only runs on port 3946)`);
            return;
        }

        console.log("🚀 Starting Stream Reminder Scheduler...");
        this.isRunning = true;

        // Run every minute to check for upcoming streams
        this.cronJob = cron.schedule("* * * * *", async () => {
            await this.checkUpcomingStreams();
        }, {
            scheduled: true,
            timezone: "Asia/Kolkata"
        });

        // Run cleanup every hour to remove old stream data from Firebase
        this.cleanupJob = cron.schedule("0 * * * *", async () => {
            await this.cleanupOldStreams();
        }, {
            scheduled: true,
            timezone: "Asia/Kolkata"
        });

        console.log("✅ Stream reminder scheduler started successfully");
    }

    /**
     * Stop the stream reminder scheduler
     */
    stop() {
        if (this.cronJob) {
            this.cronJob.stop();
            this.cronJob = null;
        }
        if (this.cleanupJob) {
            this.cleanupJob.stop();
            this.cleanupJob = null;
        }
        this.isRunning = false;
        console.log("🛑 Stream reminder scheduler stopped");
    }

    /**
     * Check for streams starting within 5 minutes and send reminders
     */
    async checkUpcomingStreams() {
        try {
            // Use current UTC time for comparison (since MongoDB stores in UTC)
            const now = new Date();
            const fiveMinutesLater = new Date(now.getTime() + 5 * 60 * 1000);

            console.log(`🕐 Current UTC time: ${now.toISOString()}`);
            console.log(`🕐 Checking for streams between: ${now.toISOString()} and ${fiveMinutesLater.toISOString()}`);

            // Get all scheduled streams and filter in JavaScript for better debugging
            const allScheduledStreams = await Stream.find({
                streamStatus: 'scheduled',
                isDeleted: { $ne: true }
            }).populate('user', 'username profilePicture firebaseDeviceToken');

            console.log(`📊 Total scheduled streams found: ${allScheduledStreams.length}`);

            // Filter streams that are in the reminder window
            const upcomingStreams = allScheduledStreams.filter(stream => {
                let streamStartTime;

                if (stream.scheduledStartTime) {
                    // For recorded streams
                    streamStartTime = stream.scheduledStartTime;
                } else if (stream.date && stream.time) {
                    // For regular streams - combine date and time
                    streamStartTime = this.combineDateAndTime(stream.date, stream.time);
                } else {
                    return false;
                }

                // Debug log for each stream
                console.log(`🔍 Checking stream "${stream.title}": ${streamStartTime.toISOString()} (now: ${now.toISOString()}, window: ${fiveMinutesLater.toISOString()})`);

                const isInWindow = streamStartTime >= now && streamStartTime <= fiveMinutesLater;
                if (isInWindow) {
                    console.log(`✅ Stream "${stream.title}" is in reminder window!`);
                }

                return isInWindow;
            });

            console.log(`🔍 Found ${upcomingStreams.length} upcoming streams (after filtering)`);

            // Debug: Log each found stream
            upcomingStreams.forEach(stream => {
                const streamTime = stream.scheduledStartTime || this.combineDateAndTime(stream.date, stream.time);
                console.log(`📺 Stream: "${stream.title}" by ${stream.user.username} at ${streamTime.toISOString()}`);
            });

            for (const stream of upcomingStreams) {
                await this.processStreamReminder(stream);
            }

        } catch (error) {
            console.error("❌ Error checking upcoming streams:", error);
        }
    }

    /**
     * Process reminder for a specific stream
     */
    async processStreamReminder(stream) {
        try {
            // Get the actual start time (either scheduledStartTime or date+time)
            const actualStartTime = stream.scheduledStartTime || this.combineDateAndTime(stream.date, stream.time);
            const reminderKey = `${stream._id}_${Math.floor(actualStartTime.getTime() / 60000)}`;

            // Skip if reminder already sent for this stream at this minute
            if (this.processedReminders.has(reminderKey)) {
                console.log(`⏭️ Reminder already sent for stream: ${stream.title}`);
                return;
            }

            console.log(`📢 Processing reminder for stream: ${stream.title} (Start time: ${actualStartTime.toISOString()})`);

            // Sync stream data to Firebase Realtime Database
            await this.syncStreamToFirebase(stream, actualStartTime);

            // Get all followers of the stream creator
            const followers = await this.getStreamCreatorFollowers(stream.user._id);

            if (followers.length === 0) {
                console.log(`ℹ️ No followers found for creator: ${stream.user.username}`);
                this.processedReminders.add(reminderKey);
                return;
            }

            console.log(`👥 Found ${followers.length} followers for creator: ${stream.user.username}`);

            // Send notifications to followers
            await this.sendFollowerReminders(stream, followers, actualStartTime);

            // Mark reminder as processed
            this.processedReminders.add(reminderKey);

            // Clean up old processed reminders (keep only last 1000)
            if (this.processedReminders.size > 1000) {
                const oldEntries = Array.from(this.processedReminders).slice(0, 500);
                oldEntries.forEach(entry => this.processedReminders.delete(entry));
            }

        } catch (error) {
            console.error(`❌ Error processing reminder for stream ${stream._id}:`, error);
        }
    }

    /**
     * Sync stream data to Firebase Realtime Database
     */
    async syncStreamToFirebase(stream, actualStartTime) {
        try {
            const streamData = {
                streamId: stream._id.toString(),
                title: stream.title,
                startTime: actualStartTime.getTime(),
                creatorId: stream.user._id.toString(),
                creatorUsername: stream.user.username,
                creatorProfilePicture: stream.user.profilePicture || null,
                streamImage: stream.streamImage || null,
                isRecorded: stream.isRecorded || false,
                syncedAt: Date.now()
            };

            // Store in Firebase Realtime Database under /scheduledStreams/{creatorId}/{streamId}
            const dbRef = admin.database().ref(`/scheduledStreams/${stream.user._id}/${stream._id}`);
            await dbRef.set(streamData);

            console.log(`✅ Synced stream ${stream._id} to Firebase (Start: ${actualStartTime.toISOString()})`);

        } catch (error) {
            console.error(`❌ Error syncing stream to Firebase:`, error);
        }
    }

    /**
     * Get all active followers of a stream creator
     */
    async getStreamCreatorFollowers(creatorId) {
        try {
            const followers = await Following.find({
                following: creatorId,
                isActive: true
            }).populate('follower', 'firebaseDeviceToken username profilePicture');

            // Filter followers with valid FCM tokens
            return followers.filter(follow => 
                follow.follower && 
                follow.follower.firebaseDeviceToken && 
                follow.follower.firebaseDeviceToken.trim() !== ''
            );

        } catch (error) {
            console.error(`❌ Error getting followers for creator ${creatorId}:`, error);
            return [];
        }
    }

    /**
     * Send reminder notifications to followers
     */
    async sendFollowerReminders(stream, followers, actualStartTime) {
        try {
            const fcmTokens = followers.map(follow => follow.follower.firebaseDeviceToken);
            const creatorName = stream.user.username;

            const notificationPayload = {
                notification: {
                    title: "🎥 Stream Starting Soon!",
                    body: `${creatorName}'s stream "${stream.title}" starts in 5 minutes!`
                },
                data: {
                    type: "stream_reminder",
                    streamId: stream._id.toString(),
                    creatorId: stream.user._id.toString(),
                    creatorUsername: creatorName,
                    streamTitle: stream.title,
                    startTime: actualStartTime.getTime().toString()
                }
            };

            // Send notifications in batches to avoid overwhelming FCM
            const batchSize = 100;
            for (let i = 0; i < fcmTokens.length; i += batchSize) {
                const batch = fcmTokens.slice(i, i + batchSize);
                
                try {
                    await sendNotification(
                        batch,
                        notificationPayload.notification.body,
                        notificationPayload.notification.title,
                        notificationPayload.data
                    );
                    
                    console.log(`✅ Sent reminder to ${batch.length} followers (batch ${Math.floor(i/batchSize) + 1})`);
                    
                    // Small delay between batches
                    if (i + batchSize < fcmTokens.length) {
                        await new Promise(resolve => setTimeout(resolve, 100));
                    }
                    
                } catch (batchError) {
                    console.error(`❌ Error sending batch notification:`, batchError);
                }
            }

            console.log(`📤 Sent reminders to ${fcmTokens.length} followers for stream: ${stream.title}`);

        } catch (error) {
            console.error(`❌ Error sending follower reminders:`, error);
        }
    }

    /**
     * Clean up old stream data from Firebase
     */
    async cleanupOldStreams() {
        try {
            const oneDayAgo = Date.now() - 24 * 60 * 60 * 1000;
            const dbRef = admin.database().ref('/scheduledStreams');
            
            const snapshot = await dbRef.once('value');
            if (!snapshot.exists()) return;

            const updates = {};
            snapshot.forEach(userSnap => {
                userSnap.forEach(streamSnap => {
                    const streamData = streamSnap.val();
                    if (streamData.startTime < oneDayAgo) {
                        updates[`${userSnap.key}/${streamSnap.key}`] = null;
                    }
                });
            });

            if (Object.keys(updates).length > 0) {
                await dbRef.update(updates);
                console.log(`🧹 Cleaned up ${Object.keys(updates).length} old streams from Firebase`);
            }

        } catch (error) {
            console.error("❌ Error cleaning up old streams:", error);
        }
    }

    /**
     * Properly combine date and time fields into a single DateTime
     * Assumes the stored time is in IST and converts to UTC
     * @param {Date} dateField - The date field from stream
     * @param {Date} timeField - The time field from stream
     * @returns {Date} - Combined datetime in UTC
     */
    combineDateAndTime(dateField, timeField) {
        try {
            // Extract date components from dateField
            const year = dateField.getFullYear();
            const month = dateField.getMonth();
            const day = dateField.getDate();

            // Extract time components from timeField
            const hours = timeField.getHours();
            const minutes = timeField.getMinutes();
            const seconds = timeField.getSeconds();

            // Create combined datetime in IST first
            const combinedIST = new Date(year, month, day, hours, minutes, seconds);

            // Convert IST to UTC by subtracting 5.5 hours
            const istOffset = 5.5 * 60 * 60 * 1000; // 5 hours 30 minutes in milliseconds
            const combinedUTC = new Date(combinedIST.getTime() - istOffset);

            console.log(`🕐 Date: ${dateField.toISOString()}, Time: ${timeField.toISOString()}`);
            console.log(`🕐 Combined IST: ${combinedIST.toISOString()}, Combined UTC: ${combinedUTC.toISOString()}`);

            return combinedUTC;
        } catch (error) {
            console.error('❌ Error combining date and time:', error);
            // Fallback to current time if there's an error
            return new Date();
        }
    }

    /**
     * Get scheduler status
     */
    getStatus() {
        return {
            isRunning: this.isRunning,
            processedRemindersCount: this.processedReminders.size,
            cronJobScheduled: !!this.cronJob,
            cleanupJobScheduled: !!this.cleanupJob
        };
    }
}

// Create singleton instance
const streamReminderScheduler = new StreamReminderScheduler();

module.exports = streamReminderScheduler;
