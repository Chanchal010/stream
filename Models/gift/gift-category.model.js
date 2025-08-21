const mongoose = require("mongoose");

const giftCategorySchema = new mongoose.Schema(
    {
        name: {
            type: String,
            required: true,
            trim: true,
            unique: true
        },
        isActive: {
            type: Boolean,
            default: true
        }
    },
    { timestamps: true, versionKey: false }
);

const GiftCategory = mongoose.model("GiftCategory", giftCategorySchema);
module.exports = GiftCategory; 