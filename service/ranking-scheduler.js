const RankingService = require('./ranking-service');

/**
 * Ranking Scheduler Service
 * Handles automated daily ranking calculations
 */

class RankingScheduler {
    constructor() {
        this.isRunning = false;
        this.intervalId = null;
        this.lastCalculationDate = null;
    }

    /**
     * Start the ranking scheduler
     * Checks every hour if daily ranking calculation is needed
     */
    start() {
        if (this.isRunning) {
            console.log("Ranking scheduler is already running");
            return;
        }

        console.log("Starting ranking scheduler...");
        this.isRunning = true;

        // Check immediately on start
        this.checkAndCalculateRankings();

        // Then check every hour (3600000 ms)
        this.intervalId = setInterval(() => {
            this.checkAndCalculateRankings();
        }, 3600000); // 1 hour

        console.log("Ranking scheduler started successfully");
    }

    /**
     * Stop the ranking scheduler
     */
    stop() {
        if (!this.isRunning) {
            console.log("Ranking scheduler is not running");
            return;
        }

        console.log("Stopping ranking scheduler...");
        
        if (this.intervalId) {
            clearInterval(this.intervalId);
            this.intervalId = null;
        }

        this.isRunning = false;
        console.log("Ranking scheduler stopped");
    }

    /**
     * Check if ranking calculation is needed and execute if necessary
     */
    async checkAndCalculateRankings() {
        try {
            const now = new Date();
            const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
            
            // Only calculate once per day, and only after 1 AM to ensure all data is captured
            if (now.getHours() >= 1 && (!this.lastCalculationDate || this.lastCalculationDate < today)) {
                console.log(`Automatic ranking calculation triggered for ${today.toISOString().split('T')[0]}`);
                
                const result = await RankingService.calculateDailyRankings(today);
                
                if (result.success) {
                    this.lastCalculationDate = today;
                    console.log(`Automatic ranking calculation completed successfully. Ranked ${result.totalCreators} creators.`);
                } else {
                    console.error("Automatic ranking calculation failed:", result.message);
                }
            }
        } catch (error) {
            console.error("Error in automatic ranking calculation:", error);
        }
    }

    /**
     * Manually trigger ranking calculation for a specific date
     * @param {Date} date - Date to calculate rankings for
     * @returns {Promise<Object>} Calculation result
     */
    async manualCalculation(date = new Date()) {
        try {
            console.log(`Manual ranking calculation triggered via scheduler for ${date.toISOString().split('T')[0]}`);
            return await RankingService.calculateDailyRankings(date);
        } catch (error) {
            console.error("Error in manual ranking calculation:", error);
            throw error;
        }
    }

    /**
     * Get scheduler status
     * @returns {Object} Scheduler status information
     */
    getStatus() {
        return {
            isRunning: this.isRunning,
            lastCalculationDate: this.lastCalculationDate,
            nextCheckTime: this.isRunning ? new Date(Date.now() + 3600000) : null
        };
    }

    /**
     * Calculate rankings for yesterday (useful for catching up missed calculations)
     */
    async calculateYesterday() {
        const yesterday = new Date();
        yesterday.setDate(yesterday.getDate() - 1);
        
        try {
            console.log(`Calculating rankings for yesterday: ${yesterday.toISOString().split('T')[0]}`);
            return await RankingService.calculateDailyRankings(yesterday);
        } catch (error) {
            console.error("Error calculating rankings for yesterday:", error);
            throw error;
        }
    }

    /**
     * Calculate rankings for a date range (useful for historical data)
     * @param {Date} startDate - Start date
     * @param {Date} endDate - End date
     * @returns {Promise<Array>} Array of calculation results
     */
    async calculateDateRange(startDate, endDate) {
        const results = [];
        const currentDate = new Date(startDate);
        
        while (currentDate <= endDate) {
            try {
                console.log(`Calculating rankings for ${currentDate.toISOString().split('T')[0]}`);
                const result = await RankingService.calculateDailyRankings(new Date(currentDate));
                results.push({
                    date: new Date(currentDate),
                    result: result
                });
            } catch (error) {
                console.error(`Error calculating rankings for ${currentDate.toISOString().split('T')[0]}:, error`);
                results.push({
                    date: new Date(currentDate),
                    error: error.message
                });
            }
            
            // Move to next day
            currentDate.setDate(currentDate.getDate() + 1);
            
            // Add a small delay to prevent overwhelming the database
            await new Promise(resolve => setTimeout(resolve, 1000));
        }
        
        return results;
    }
}

// Create singleton instance
const rankingScheduler = new RankingScheduler();

module.exports = rankingScheduler;