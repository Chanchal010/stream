/**
 * Stream Reminder System Test
 * Basic test to verify the reminder system functionality
 */

const mongoose = require('mongoose');
const config = require('../config');

// Import models
const Stream = require('../Models/stream/stream.model');
const User = require('../Models/auth/user/user.model');
const Following = require('../Models/auth/user/following.model');

// Import the scheduler
const streamReminderScheduler = require('../service/stream-reminder-scheduler');

/**
 * Test the stream reminder system
 */
async function testStreamReminderSystem() {
    try {
        console.log('🧪 Starting Stream Reminder System Test...');

        // Connect to MongoDB
        await mongoose.connect(config.mongodb.uri);
        console.log('✅ Connected to MongoDB');

        // Test 1: Check scheduler status
        console.log('\n📊 Test 1: Scheduler Status');
        const status = streamReminderScheduler.getStatus();
        console.log('Scheduler Status:', status);

        // Test 2: Find upcoming streams
        console.log('\n🔍 Test 2: Finding Upcoming Streams');
        const now = Date.now();
        const fiveMinutesLater = now + 5 * 60 * 1000;

        const upcomingStreams = await Stream.find({
            streamStatus: 'scheduled',
            scheduledStartTime: {
                $gte: new Date(now),
                $lte: new Date(fiveMinutesLater)
            },
            isDeleted: { $ne: true }
        }).populate('user', 'username profilePicture firebaseDeviceToken');

        console.log(`Found ${upcomingStreams.length} upcoming streams`);
        upcomingStreams.forEach(stream => {
            console.log(`- ${stream.title} by ${stream.user.username} at ${stream.scheduledStartTime}`);
        });

        // Test 3: Check follower relationships
        console.log('\n👥 Test 3: Checking Follower Relationships');
        const totalFollowRelations = await Following.countDocuments({ isActive: true });
        console.log(`Total active follow relationships: ${totalFollowRelations}`);

        // Test 4: Check users with FCM tokens
        console.log('\n📱 Test 4: Users with FCM Tokens');
        const usersWithTokens = await User.countDocuments({
            firebaseDeviceToken: { $exists: true, $ne: null, $ne: '' }
        });
        console.log(`Users with FCM tokens: ${usersWithTokens}`);

        // Test 5: Sample follower query for a creator
        console.log('\n🎯 Test 5: Sample Follower Query');
        const sampleCreator = await User.findOne({ isStreamCreator: true });
        if (sampleCreator) {
            const followers = await Following.find({
                following: sampleCreator._id,
                isActive: true
            }).populate('follower', 'firebaseDeviceToken username');

            const followersWithTokens = followers.filter(follow => 
                follow.follower && 
                follow.follower.firebaseDeviceToken && 
                follow.follower.firebaseDeviceToken.trim() !== ''
            );

            console.log(`Creator: ${sampleCreator.username}`);
            console.log(`Total followers: ${followers.length}`);
            console.log(`Followers with FCM tokens: ${followersWithTokens.length}`);
        } else {
            console.log('No stream creators found');
        }

        console.log('\n✅ Stream Reminder System Test Completed Successfully!');

    } catch (error) {
        console.error('❌ Test failed:', error);
    } finally {
        // Close MongoDB connection
        await mongoose.connection.close();
        console.log('🔌 MongoDB connection closed');
    }
}

/**
 * Create a test stream for demonstration
 */
async function createTestStream() {
    try {
        console.log('🎬 Creating test stream...');

        // Find a test user
        const testUser = await User.findOne({ isStreamCreator: true });
        if (!testUser) {
            console.log('❌ No stream creator found for test');
            return;
        }

        // Create a stream starting in 4 minutes (within reminder window)
        const startTime = new Date(Date.now() + 4 * 60 * 1000);

        const testStream = new Stream({
            user: testUser._id,
            title: 'Test Stream for Reminder System',
            caption: [], // Add valid category IDs if needed
            date: startTime,
            time: startTime,
            scheduledStartTime: startTime,
            streamStatus: 'scheduled',
            streamKey: `test_${Date.now()}`,
            isRecorded: true,
            processingStatus: 'ready'
        });

        await testStream.save();
        console.log(`✅ Test stream created: ${testStream.title}`);
        console.log(`📅 Scheduled for: ${startTime.toISOString()}`);
        console.log(`🆔 Stream ID: ${testStream._id}`);

        return testStream;

    } catch (error) {
        console.error('❌ Failed to create test stream:', error);
    }
}

// Run tests based on command line arguments
const args = process.argv.slice(2);

if (args.includes('--create-test')) {
    // Connect and create test stream
    mongoose.connect(config.mongodb.uri)
        .then(createTestStream)
        .then(() => mongoose.connection.close())
        .catch(console.error);
} else {
    // Run the main test
    testStreamReminderSystem();
}
