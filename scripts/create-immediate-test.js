/**
 * Create a test stream that should trigger immediately
 * This creates a stream starting in 2 minutes to test the reminder system
 */

const mongoose = require('mongoose');
const config = require('../config');
const Stream = require('../Models/stream/stream.model');
const User = require('../Models/auth/user/user.model');

async function createImmediateTestStream() {
    try {
        console.log('🎬 Creating immediate test stream...\n');

        // Connect to MongoDB
        await mongoose.connect(config.mongodb.uri);
        console.log('✅ Connected to MongoDB');

        // Find a creator
        const creator = await User.findOne({ isStreamCreator: true });
        if (!creator) {
            console.log('❌ No stream creator found');
            return;
        }

        console.log(`👤 Using creator: ${creator.username} (${creator._id})`);
        console.log(`📱 Creator has FCM token: ${!!creator.firebaseDeviceToken}`);

        // Create stream starting in 2 minutes (UTC time)
        const now = new Date();
        const startTime = new Date(now.getTime() + 2 * 60 * 1000); // 2 minutes from now

        console.log(`🕐 Current UTC: ${now.toISOString()}`);
        console.log(`🕐 Stream start UTC: ${startTime.toISOString()}`);

        // Create date and time fields like the frontend does
        const dateOnly = new Date(startTime.getFullYear(), startTime.getMonth(), startTime.getDate());
        const timeOnly = new Date(1970, 0, 1, startTime.getHours(), startTime.getMinutes(), startTime.getSeconds());

        console.log(`📅 Date field: ${dateOnly.toISOString()}`);
        console.log(`⏰ Time field: ${timeOnly.toISOString()}`);

        // Helper function to combine date and time (same as scheduler)
        function combineDateAndTime(dateField, timeField) {
            const year = dateField.getFullYear();
            const month = dateField.getMonth();
            const day = dateField.getDate();
            const hours = timeField.getHours();
            const minutes = timeField.getMinutes();
            const seconds = timeField.getSeconds();
            return new Date(year, month, day, hours, minutes, seconds);
        }

        const combinedCheck = combineDateAndTime(dateOnly, timeOnly);
        console.log(`🎯 Combined check: ${combinedCheck.toISOString()}`);

        const testStream = new Stream({
            user: creator._id,
            title: `IMMEDIATE TEST - ${now.toLocaleTimeString()}`,
            caption: [],
            date: dateOnly,
            time: timeOnly,
            streamStatus: 'scheduled',
            streamKey: `immediate_test_${Date.now()}`,
            isRecorded: false,
            processingStatus: 'ready'
        });

        await testStream.save();

        console.log('\n✅ Immediate test stream created!');
        console.log(`📺 Title: ${testStream.title}`);
        console.log(`🆔 ID: ${testStream._id}`);
        console.log(`📅 Stored Date: ${testStream.date.toISOString()}`);
        console.log(`⏰ Stored Time: ${testStream.time.toISOString()}`);
        console.log(`🎯 Combined DateTime: ${combineDateAndTime(testStream.date, testStream.time).toISOString()}`);
        
        console.log('\n🔔 This stream should trigger reminder notifications within 1-2 minutes!');
        console.log('📊 Monitor with: pm2 logs superbuzz-backend');

        // Check if this stream would be found by the current logic
        const twoMinutesLater = new Date(now.getTime() + 2 * 60 * 1000);
        const fiveMinutesLater = new Date(now.getTime() + 5 * 60 * 1000);
        const streamStartTime = combineDateAndTime(testStream.date, testStream.time);
        
        const wouldBeFound = streamStartTime >= now && streamStartTime <= fiveMinutesLater;
        console.log(`\n🔍 Would this stream be found by scheduler? ${wouldBeFound ? '✅ YES' : '❌ NO'}`);
        console.log(`   Stream time: ${streamStartTime.toISOString()}`);
        console.log(`   Current time: ${now.toISOString()}`);
        console.log(`   Window end: ${fiveMinutesLater.toISOString()}`);

    } catch (error) {
        console.error('❌ Error creating immediate test stream:', error);
    } finally {
        await mongoose.connection.close();
        console.log('\n🔌 MongoDB connection closed');
    }
}

// Run the script
createImmediateTestStream();
