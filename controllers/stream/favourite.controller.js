const mongoose = require("mongoose");
const Favourite = require("../../Models/stream/favourite.model");
const Stream = require("../../Models/stream/stream.model");
const User = require("../../Models/auth/user/user.model");

// Add a stream to favorites
const addFavourite = async (req, res) => {
    try {
        const { streamId } = req.body;
        const currentUserId = req.user._id;

        if (!streamId) {
            return res.status(400).json({
                status: 400,
                message: "Stream ID is required"
            });
        }
        // Validate streamId
        if (!mongoose.Types.ObjectId.isValid(streamId)) {
            return res.status(400).json({
                status: 400,
                message: "Invalid stream ID format"
            });
        }
        // Check if stream exists and get the stream creator's ID
        const stream = await Stream.findById(streamId);
        if (!stream) {
            return res.status(404).json({
                status: 404,
                message: "Stream not found"
            });
        }
        // The user ID to store is the stream creator's ID
        const streamCreatorId = stream.user;
        // Check if already in favorites for this specific user
        const existingFavourite = await Favourite.findOne({
            streamerUserId: streamCreatorId,
            whoGaveFavourite: currentUserId.toString(),
            stream: streamId
        });
        if (existingFavourite) {
            // If already exists, update the isFavourite status
            existingFavourite.isFavourite = true;
            existingFavourite.isContact = true;
            await existingFavourite.save();

            return res.status(200).json({
                status: 200,
                success: true,
                message: "Stream updated in favorites and added to contacts",
                data: existingFavourite
            });
        }
        console.log(currentUserId.toString());
        // Create new favorite with stream creator as the user
        const favourite = new Favourite({
            streamerUserId: streamCreatorId,
            whoGaveFavourite: currentUserId.toString(),
            stream: streamId,
            isFavourite: true,
            isContact: true
        });
        console.log(currentUserId.toString());
        await favourite.save();
        console.log(favourite);
        console.log(currentUserId.toString());
        // Populate the favorite with stream and user data
        const populatedFavourite = await Favourite.findById(favourite._id)
            .populate({
                path: "stream",
                populate: {
                    path: "caption",
                    select: "name isActive"
                }
            })
            .populate({
                path: "streamerUserId",
                select: "username email"
            });

        return res.status(201).json({
            status: 201,
            success: true,
            message: "Stream added to favorites",
            data: populatedFavourite
        });
    } catch (error) {
        console.error("Error adding favorite:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to add favorite",
            error: error.message
        });
    }
};

// Remove a stream from favorites
const removeFavourite = async (req, res) => {
    try {
        const { streamId } = req.body;

        if (!streamId) {
            return res.status(400).json({
                status: 400,
                message: "Stream ID is required"
            });
        }

        // Validate streamId
        if (!mongoose.Types.ObjectId.isValid(streamId)) {
            return res.status(400).json({
                status: 400,
                message: "Invalid stream ID format"
            });
        }

        // Get the stream to find the creator's ID
        const stream = await Stream.findById(streamId);
        if (!stream) {
            return res.status(404).json({
                status: 404,
                message: "Stream not found"
            });
        }

        // The user ID is the stream creator's ID
        const streamCreatorId = stream.user;

        // Find the favorite
        const favourite = await Favourite.findOne({
            streamerUserId: streamCreatorId,
            stream: streamId
        });

        if (!favourite) {
            return res.status(404).json({
                status: 404,
                message: "This stream is not in favorites"
            });
        }

        // Update isFavourite status instead of deleting
        favourite.isFavourite = false;
        await favourite.save();

        return res.status(200).json({
            status: 200,
            success: true,
            message: "Stream removed from favorites",
            data: favourite
        });
    } catch (error) {
        console.error("Error removing favorite:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to remove favorite",
            error: error.message
        });
    }
};

// Get all favorites for a stream creator
const getCreatorFavourites = async (req, res) => {
    try {
        const { creatorId } = req.params;
        
        // Validate creatorId
        if (!mongoose.Types.ObjectId.isValid(creatorId)) {
            return res.status(400).json({
                status: 400,
                message: "Invalid creator ID format"
            });
        }

        // Check if creator exists
        const creator = await User.findById(creatorId);
        if (!creator) {
            return res.status(404).json({
                status: 404,
                message: "Creator not found"
            });
        }

        // Get all active favorites for the creator
        const favourites = await Favourite.find({
            streamerUserId: creatorId,
            isFavourite: true
        })
            .populate({
                path: "stream",
                populate: {
                    path: "caption",
                    select: "name isActive"
                }
            })
            .populate({
                path: "streamerUserId",
                select: "username email isStreamCreator"
            })
            .sort({ createdAt: -1 }); // Most recently added first

        return res.status(200).json({
            status: 200,
            success: true,
            total: favourites.length,
            message: "Creator's favorites retrieved successfully",
            data: favourites
        });
    } catch (error) {
        console.error("Error getting creator's favorites:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to get creator's favorites",
            error: error.message
        });
    }
};

// Get all favorites by the current logged-in user
const getUserFavourites = async (req, res) => {
    try {
        const currentUserId = req.user._id;

        // Get all active favorites given by the current user
        const favourites = await Favourite.find({
            whoGaveFavourite: currentUserId.toString(),
            isFavourite: true
        })
            .populate({
                path: "stream",
                populate: {
                    path: "caption",
                    select: "name isActive"
                },
                select: "title caption date time streamStatus streamKey rtmpUrl playbackUrls streamImage" // Added streamImage
            })
            .populate({
                path: "streamerUserId",
                select: "username email isStreamCreator profilePicture" // Added profilePicture
            })
            .sort({ createdAt: -1 }); // Most recently added first

        return res.status(200).json({
            status: 200,
            success: true,
            total: favourites.length,
            message: "User's favorites retrieved successfully",
            data: favourites
        });
    } catch (error) {
        console.error("Error getting user's favorites:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to get user's favorites",
            error: error.message
        });
    }
};

// Check if a stream is in favorites
const checkFavourite = async (req, res) => {
    try {
        const { streamId } = req.params;

        if (!streamId) {
            return res.status(400).json({
                status: 400,
                message: "Stream ID is required"
            });
        }

        // Validate streamId
        if (!mongoose.Types.ObjectId.isValid(streamId)) {
            return res.status(400).json({
                status: 400,
                message: "Invalid stream ID format"
            });
        }

        // Get the stream to find the creator's ID
        const stream = await Stream.findById(streamId);
        if (!stream) {
            return res.status(404).json({
                status: 404,
                message: "Stream not found"
            });
        }

        // The user ID is the stream creator's ID
        const streamCreatorId = stream.user;

        // Check if stream is in favorites
        const favourite = await Favourite.findOne({
            streamerUserId: streamCreatorId,
            stream: streamId,
            isFavourite: true
        });

        return res.status(200).json({
            status: 200,
            success: true,
            isFavourite: !!favourite,
            message: favourite ? "Stream is in favorites" : "Stream is not in favorites",
            data: favourite || null
        });
    } catch (error) {
        console.error("Error checking favorite status:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to check favorite status",
            error: error.message
        });
    }
};

// Toggle favorite status (add if not in favorites, remove if already in favorites)
const toggleFavourite = async (req, res) => {
    try {
        const { streamId } = req.body;

        if (!streamId) {
            return res.status(400).json({
                status: 400,
                message: "Stream ID is required"
            });
        }

        // Validate streamId
        if (!mongoose.Types.ObjectId.isValid(streamId)) {
            return res.status(400).json({
                status: 400,
                message: "Invalid stream ID format"
            });
        }

        // Check if stream exists and get the stream creator's ID
        const stream = await Stream.findById(streamId);
        if (!stream) {
            return res.status(404).json({
                status: 404,
                message: "Stream not found"
            });
        }

        // The user ID to store is the stream creator's ID
        const streamCreatorId = stream.user;

        // Find existing favorite
        let favourite = await Favourite.findOne({
            streamerUserId: streamCreatorId,
            stream: streamId
        });

        if (favourite) {
            // Toggle the isFavourite status
            favourite.isFavourite = !favourite.isFavourite;
            await favourite.save();

            const action = favourite.isFavourite ? "added to" : "removed from";
            
            return res.status(200).json({
                status: 200,
                success: true,
                isFavourite: favourite.isFavourite,
                message: `Stream ${action} favorites`,
                data: favourite
            });
        } else {
            // Create new favorite
            favourite = new Favourite({
                streamerUserId: streamCreatorId,
                stream: streamId,
                isFavourite: true
            });

            await favourite.save();

            return res.status(201).json({
                status: 201,
                success: true,
                isFavourite: true,
                message: "Stream added to favorites",
                data: favourite
            });
        }
    } catch (error) {
        console.error("Error toggling favorite:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to toggle favorite",
            error: error.message
        });
    }
};  

// Get most favorited streams
const getMostFavoritedStreams = async (req, res) => {
    try {
        // Aggregate to count favorites by stream
        const favoriteCounts = await Favourite.aggregate([
            { $match: { isFavourite: true } },
            { $group: { _id: "$stream", count: { $sum: 1 } } },
            { $sort: { count: -1 } },
            { $limit: 10 } // Get top 10 most favorited
        ]);

        // Get the stream IDs
        const streamIds = favoriteCounts.map(item => item._id);
        
        // Fetch the actual streams (excluding soft-deleted)
        const streams = await Stream.find({
            _id: { $in: streamIds },
            isDeleted: { $ne: true }
        })
            .populate({
                path: "caption",
                select: "name isActive"
            })
            .populate({
                path: "streamerUserId",
                select: "username email isStreamCreator"
            });
        
        // Combine the streams with their favorite counts
        const result = streams.map(stream => {
            const favoriteData = favoriteCounts.find(item => item._id.toString() === stream._id.toString());
            return {
                stream,
                favoriteCount: favoriteData ? favoriteData.count : 0
            };
        }).sort((a, b) => b.favoriteCount - a.favoriteCount);

        return res.status(200).json({
            status: 200,
            success: true,  
            total: result.length,
            message: "Most favorited streams retrieved successfully",
            data: result
        });
    } catch (error) {
        console.error("Error getting most favorited streams:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to get most favorited streams",
            error: error.message
        });
    }
};

// Add a streamer to user's contacts when favoriting their stream
const addToContacts = async (req, res) => {
    try {
        const { streamId } = req.body;
        const currentUserId = req.user._id;

        if (!streamId) {
            return res.status(400).json({
                status: 400,
                message: "Stream ID is required"
            });
        }

        // Validate streamId
        if (!mongoose.Types.ObjectId.isValid(streamId)) {
            return res.status(400).json({
                status: 400,
                message: "Invalid stream ID format"
            });
        }

        // Check if stream exists and get the stream creator's ID
        const stream = await Stream.findById(streamId);
        if (!stream) {
            return res.status(404).json({
                status: 404,
                message: "Stream not found"
            });
        }

        // The user ID to store is the stream creator's ID
        const streamCreatorId = stream.user;

        // Check if the stream creator is already in the user's contacts
        const existingContact = await Favourite.findOne({
            streamerUserId: streamCreatorId,
            whoGaveFavourite: currentUserId.toString(),
            isContact: true
        });

        if (existingContact) {
            return res.status(200).json({
                status: 200,
                success: true,
                message: "Streamer is already in your contacts",
                data: existingContact
            });
        }

        // Create new contact entry or update existing favorite record
        let contact;
        
        // Check if there's already a favorite record for any stream from this creator
        const existingFavRecord = await Favourite.findOne({
            streamerUserId: streamCreatorId,
            whoGaveFavourite: currentUserId.toString()
        });
        
        if (existingFavRecord) {
            // Update the existing record to mark it as a contact
            existingFavRecord.isContact = true;
            contact = await existingFavRecord.save();
        } else {
            // Create new contact record
            contact = new Favourite({
                streamerUserId: streamCreatorId,
                whoGaveFavourite: currentUserId.toString(),
                stream: streamId,
                isFavourite: false, // Not favoriting the stream, just adding to contacts
                isContact: true
            });
            await contact.save();
        }

        // Populate the contact with user data
        const populatedContact = await Favourite.findById(contact._id)
            .populate({
                path: "streamerUserId",
                select: "username email isStreamCreator profilePicture"
            });

        return res.status(201).json({
            status: 201,
            success: true,
            message: "Streamer added to contacts",
            data: populatedContact
        });
    } catch (error) {
        console.error("Error adding to contacts:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to add to contacts",
            error: error.message
        });
    }
};

// Get all contacts of the current user
const getUserContacts = async (req, res) => {
    try {
        const currentUserId = req.user._id;

        // Get all contacts for the current user
        const contacts = await Favourite.find({
            whoGaveFavourite: currentUserId.toString(),
            isContact: true
        })
            .populate({
                path: "streamerUserId",
                select: "username email isStreamCreator profilePicture" // Already includes profilePicture
            })
            .populate({
                path: "stream",
                select: "title streamStatus streamImage" // Added stream data with streamImage
            })
            .sort({ createdAt: -1 });

        // Group by streamer to eliminate duplicates
        const uniqueStreamers = {};
        contacts.forEach(contact => {
            const streamerId = contact.streamerUserId._id.toString();
            if (!uniqueStreamers[streamerId]) {
                uniqueStreamers[streamerId] = contact;
            }
        });

        const uniqueContacts = Object.values(uniqueStreamers);

        return res.status(200).json({
            status: 200,
            success: true,
            total: uniqueContacts.length,
            message: "User's contacts retrieved successfully",
            data: uniqueContacts
        });
    } catch (error) {
        console.error("Error getting user's contacts:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to get user's contacts",
            error: error.message
        });
    }
};

module.exports = {
    addFavourite,
    removeFavourite,
    getCreatorFavourites,
    getUserFavourites,
    checkFavourite,
    toggleFavourite,
    getMostFavoritedStreams,
    addToContacts,
    getUserContacts
};
