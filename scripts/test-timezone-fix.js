/**
 * Test the timezone fix for stream reminders
 */

const mongoose = require('mongoose');
const config = require('../config');
const Stream = require('../Models/stream/stream.model');
const User = require('../Models/auth/user/user.model');

async function testTimezoneFix() {
    try {
        console.log('🧪 Testing timezone fix...\n');

        // Connect to MongoDB
        await mongoose.connect(config.mongodb.uri);
        console.log('✅ Connected to MongoDB');

        // Find a creator
        const creator = await User.findOne({ isStreamCreator: true });
        if (!creator) {
            console.log('❌ No stream creator found');
            return;
        }

        console.log(`👤 Using creator: ${creator.username}`);

        // Current time
        const now = new Date();
        console.log(`🕐 Current UTC: ${now.toISOString()}`);

        // Create a stream for 3 minutes from now in IST
        const istOffset = 5.5 * 60 * 60 * 1000;
        const nowIST = new Date(now.getTime() + istOffset);
        const futureIST = new Date(nowIST.getTime() + 3 * 60 * 1000); // 3 minutes from now in IST

        console.log(`🕐 Current IST: ${nowIST.toISOString()}`);
        console.log(`🕐 Target IST (3 min): ${futureIST.toISOString()}`);

        // Create date and time fields as they would be stored from frontend
        const dateOnly = new Date(futureIST.getFullYear(), futureIST.getMonth(), futureIST.getDate());
        const timeOnly = new Date(1970, 0, 1, futureIST.getHours(), futureIST.getMinutes(), futureIST.getSeconds());

        console.log(`📅 Date field: ${dateOnly.toISOString()}`);
        console.log(`⏰ Time field: ${timeOnly.toISOString()}`);

        // Test the combination logic (same as scheduler)
        function combineDateAndTime(dateField, timeField) {
            const year = dateField.getFullYear();
            const month = dateField.getMonth();
            const day = dateField.getDate();
            const hours = timeField.getHours();
            const minutes = timeField.getMinutes();
            const seconds = timeField.getSeconds();

            // Create combined datetime in IST first
            const combinedIST = new Date(year, month, day, hours, minutes, seconds);
            
            // Convert IST to UTC by subtracting 5.5 hours
            const istOffset = 5.5 * 60 * 60 * 1000;
            const combinedUTC = new Date(combinedIST.getTime() - istOffset);
            
            return combinedUTC;
        }

        const combinedUTC = combineDateAndTime(dateOnly, timeOnly);
        console.log(`🎯 Combined UTC: ${combinedUTC.toISOString()}`);

        // Check if this would be in the reminder window
        const fiveMinutesLater = new Date(now.getTime() + 5 * 60 * 1000);
        const wouldBeFound = combinedUTC >= now && combinedUTC <= fiveMinutesLater;
        
        console.log(`\n🔍 Would be found by scheduler? ${wouldBeFound ? '✅ YES' : '❌ NO'}`);
        console.log(`   Stream UTC: ${combinedUTC.toISOString()}`);
        console.log(`   Current UTC: ${now.toISOString()}`);
        console.log(`   Window end: ${fiveMinutesLater.toISOString()}`);

        // Create the test stream
        const testStream = new Stream({
            user: creator._id,
            title: `TIMEZONE TEST - ${nowIST.toLocaleTimeString('en-IN')}`,
            caption: [],
            date: dateOnly,
            time: timeOnly,
            streamStatus: 'scheduled',
            streamKey: `timezone_test_${Date.now()}`,
            isRecorded: false,
            processingStatus: 'ready'
        });

        await testStream.save();

        console.log('\n✅ Timezone test stream created!');
        console.log(`📺 Title: ${testStream.title}`);
        console.log(`🆔 ID: ${testStream._id}`);
        console.log('\n🔔 This should trigger within 3 minutes!');
        console.log('📊 Monitor with: pm2 logs superbuzz-backend');

    } catch (error) {
        console.error('❌ Error in timezone test:', error);
    } finally {
        await mongoose.connection.close();
        console.log('\n🔌 MongoDB connection closed');
    }
}

// Run the test
testTimezoneFix();
