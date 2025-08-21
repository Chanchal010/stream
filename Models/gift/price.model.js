const mongoose = require("mongoose");

const priceSchema = new mongoose.Schema(
    {
        diamondCount: {
            type: Number,
            required: true,
            min: 1
        },
        price: {
            type: Number,
            required: true,
            min: 0
        },
        currency: {
            type: String,
            required: true,
            default: "INR"
        },
        isActive: {
            type: Boolean,
            default: true
        }
    },
    { timestamps: true, versionKey: false }
);

const Price = mongoose.model("Price", priceSchema);
module.exports = Price; 