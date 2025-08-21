const mongoose = require("mongoose");

const favouriteSchema = new mongoose.Schema({
    streamerUserId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true,
    },
    whoGaveFavourite: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true,
    },
    stream: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Stream",
        required: true,
    },
    isFavourite: {
        type: Boolean,
        default: false,
    },
    isContact: {
        type: Boolean,
        default: false,
    },
}, { timestamps: true, versionKey: false });

const Favourite = mongoose.model("Favourite", favouriteSchema);

module.exports = Favourite;