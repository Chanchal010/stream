const mongoose = require("mongoose");

const giftSchema = new mongoose.Schema(
    {
        name: {
            type: String,
            required: true,
            trim: true
        },
        icon: {
            type: String,
            required: true
        },
        diamonds: {
            icon: {
                type: String,
                required: true
            },
            diamondCount: {
                type: Number,
                required: true,
                min: 1
            }
        },
        category: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "GiftCategory",
            required: true
        },
        isActive: {
            type: Boolean,
            default: true
        }
    },
    { timestamps: true, versionKey: false }
);

const Gift = mongoose.model("Gift", giftSchema);
module.exports = Gift; 