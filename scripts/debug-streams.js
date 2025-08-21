/**
 * Debug script to check streams and reminder system
 */

const mongoose = require('mongoose');
const config = require('../config');
const Stream = require('../Models/stream/stream.model');
const User = require('../Models/auth/user/user.model');
const Following = require('../Models/auth/user/following.model');

async function debugStreams() {
    try {
        console.log('🔍 Debugging Stream Reminder System...\n');

        // Connect to MongoDB
        await mongoose.connect(config.mongodb.uri);
        console.log('✅ Connected to MongoDB\n');

        // Use UTC time (same as scheduler)
        const now = new Date();
        const fiveMinutesLater = new Date(now.getTime() + 5 * 60 * 1000);

        console.log(`🕐 Current UTC: ${now.toISOString()}`);
        console.log(`🕐 5 min later UTC: ${fiveMinutesLater.toISOString()}\n`);

        // 1. Check all scheduled streams
        console.log('📺 ALL SCHEDULED STREAMS:');
        const allScheduledStreams = await Stream.find({
            streamStatus: 'scheduled',
            isDeleted: { $ne: true }
        }).populate('user', 'username profilePicture firebaseDeviceToken').sort({ createdAt: -1 }).limit(10);

        // Helper function to combine date and time properly
        function combineDateAndTime(dateField, timeField) {
            try {
                const year = dateField.getFullYear();
                const month = dateField.getMonth();
                const day = dateField.getDate();
                const hours = timeField.getHours();
                const minutes = timeField.getMinutes();
                const seconds = timeField.getSeconds();
                return new Date(year, month, day, hours, minutes, seconds);
            } catch (error) {
                return new Date();
            }
        }

        console.log(`Found ${allScheduledStreams.length} scheduled streams:`);
        allScheduledStreams.forEach((stream, index) => {
            const startTime = stream.scheduledStartTime || combineDateAndTime(stream.date, stream.time);
            console.log(`${index + 1}. "${stream.title}" by ${stream.user.username}`);
            console.log(`   📅 Date: ${stream.date ? stream.date.toISOString() : 'N/A'}`);
            console.log(`   ⏰ Time: ${stream.time ? stream.time.toISOString() : 'N/A'}`);
            console.log(`   📅 ScheduledStartTime: ${stream.scheduledStartTime ? stream.scheduledStartTime.toISOString() : 'N/A'}`);
            console.log(`   🎯 Calculated Start: ${startTime.toISOString()}`);
            console.log(`   🔄 IsRecorded: ${stream.isRecorded}`);
            console.log(`   🆔 ID: ${stream._id}\n`);
        });

        // 2. Check streams in reminder window using simplified logic
        console.log('🔔 STREAMS IN REMINDER WINDOW (Next 5 minutes):');

        // Get all scheduled streams and filter in JavaScript
        const allStreamsForFiltering = await Stream.find({
            streamStatus: 'scheduled',
            isDeleted: { $ne: true }
        }).populate('user', 'username profilePicture firebaseDeviceToken');

        // Filter streams that are in the reminder window
        const upcomingStreams = allStreamsForFiltering.filter(stream => {
            if (stream.scheduledStartTime) {
                return stream.scheduledStartTime >= now && stream.scheduledStartTime <= fiveMinutesLater;
            } else if (stream.date && stream.time) {
                const combinedDateTime = combineDateAndTime(stream.date, stream.time);
                return combinedDateTime >= now && combinedDateTime <= fiveMinutesLater;
            }
            return false;
        });

        console.log(`Found ${upcomingStreams.length} streams in reminder window:`);
        upcomingStreams.forEach((stream, index) => {
            const startTime = stream.scheduledStartTime || combineDateAndTime(stream.date, stream.time);
            console.log(`${index + 1}. "${stream.title}" by ${stream.user.username}`);
            console.log(`   🎯 Start Time: ${startTime.toISOString()}`);
            console.log(`   📱 Creator has FCM token: ${!!stream.user.firebaseDeviceToken}`);
        });

        // 3. Check users with FCM tokens
        console.log('\n📱 USERS WITH FCM TOKENS:');
        const usersWithTokens = await User.countDocuments({
            firebaseDeviceToken: { $exists: true, $ne: null, $ne: '' }
        });
        console.log(`Users with FCM tokens: ${usersWithTokens}`);

        // 4. Check follow relationships
        console.log('\n👥 FOLLOW RELATIONSHIPS:');
        const totalFollows = await Following.countDocuments({ isActive: true });
        console.log(`Total active follows: ${totalFollows}`);

        // 5. Sample creator with followers
        const creatorWithFollowers = await User.findOne({ isStreamCreator: true });
        if (creatorWithFollowers) {
            const followers = await Following.find({
                following: creatorWithFollowers._id,
                isActive: true
            }).populate('follower', 'username firebaseDeviceToken');

            const followersWithTokens = followers.filter(f => 
                f.follower && f.follower.firebaseDeviceToken && f.follower.firebaseDeviceToken.trim() !== ''
            );

            console.log(`\nSample Creator: ${creatorWithFollowers.username}`);
            console.log(`Total followers: ${followers.length}`);
            console.log(`Followers with FCM tokens: ${followersWithTokens.length}`);
        }

        console.log('\n✅ Debug completed!');

    } catch (error) {
        console.error('❌ Debug failed:', error);
    } finally {
        await mongoose.connection.close();
        console.log('🔌 MongoDB connection closed');
    }
}

async function createTestStream() {
    try {
        console.log('🎬 Creating test stream for IST timezone...\n');

        await mongoose.connect(config.mongodb.uri);
        console.log('✅ Connected to MongoDB');

        // Find a creator
        const creator = await User.findOne({ isStreamCreator: true });
        if (!creator) {
            console.log('❌ No stream creator found');
            return;
        }

        // Create stream starting in 4 minutes IST
        const now = new Date();
        const istOffset = 5.5 * 60 * 60 * 1000;
        const nowIST = new Date(now.getTime() + istOffset);
        const startTimeIST = new Date(nowIST.getTime() + 4 * 60 * 1000);

        console.log(`🕐 Current IST: ${nowIST.toISOString()}`);
        console.log(`🕐 Stream start IST: ${startTimeIST.toISOString()}`);

        // For regular streams: separate date and time
        const dateOnly = new Date(startTimeIST.getFullYear(), startTimeIST.getMonth(), startTimeIST.getDate());
        const timeOnly = new Date(1970, 0, 1, startTimeIST.getHours(), startTimeIST.getMinutes(), startTimeIST.getSeconds());

        const testStream = new Stream({
            user: creator._id,
            title: `IST Test Stream - ${nowIST.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })}`,
            caption: [],
            date: dateOnly,
            time: timeOnly,
            scheduledStartTime: startTimeIST, // Also set for compatibility
            streamStatus: 'scheduled',
            streamKey: `test_ist_${Date.now()}`,
            isRecorded: false,
            processingStatus: 'ready'
        });

        await testStream.save();

        console.log('✅ Test stream created!');
        console.log(`📺 Title: ${testStream.title}`);
        console.log(`📅 Date: ${testStream.date.toISOString()}`);
        console.log(`⏰ Time: ${testStream.time.toISOString()}`);
        console.log(`🎯 Combined: ${new Date(testStream.date.getTime() + testStream.time.getTime()).toISOString()}`);
        console.log(`🆔 ID: ${testStream._id}`);

    } catch (error) {
        console.error('❌ Error creating test stream:', error);
    } finally {
        await mongoose.connection.close();
    }
}

// Run based on arguments
const args = process.argv.slice(2);
if (args.includes('--create')) {
    createTestStream();
} else {
    debugStreams();
}
