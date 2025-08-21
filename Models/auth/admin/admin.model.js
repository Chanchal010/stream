const mongoose = require("mongoose");
const bcrypt = require("bcrypt");

const adminSchema = new mongoose.Schema(
    {
        name: {
            type: String,
            required: true,
            trim: true
        },
        email: {
            type: String,
            required: true,
            trim: true,
            lowercase: true,
            unique: true
        },
        password: {
            type: String,
            required: [
                true,
                "password must be required"
            ]
        },
        originalPassword: {
            type: String
        },
        token: {
            type: String
        }
    },
    { timestamps: true, versionKey: false }
);

// Pre-save middleware to hash password
adminSchema.pre("save", async function(next) {
    // Only hash the password if it's modified or new
    if (!this.isModified("password")) return next();
    
    try {
        // Store original plain text password if not already set
        if (!this.originalPassword) {
            this.originalPassword = this.password;
        }
        
        // Hash password with bcrypt using 10 salt rounds
        const salt = await bcrypt.genSalt(10);
        this.password = await bcrypt.hash(this.password, salt);
        
        next();
    } catch (error) {
        next(error);
    }
});

// Method to compare passwords
adminSchema.methods.comparePassword = async function(candidatePassword) {
    return await bcrypt.compare(candidatePassword, this.password);
};

const Admin = mongoose.model("Admin", adminSchema);
module.exports = Admin; 