import { Candle } from "../models/Candle.js";
import { SYMBOLS } from "../config/env.js";

const HOUR = 3600 * 1000;

export const floorToHour = (ms) => Math.floor(ms / HOUR) * HOUR;

// Convert 1-minute candles into 1-hour candles inside MongoDB.

export async function rollupHourly({ symbol, from, to }) {
  await Candle.aggregate([
    // Select 1-minute candles in the given time range
    {
      $match: {
        symbol,
        interval: "1m",
        openTime: {
          $gte: new Date(from),
          $lt: new Date(to),
        },
      },
    },

    // Sort oldest first
    {
      $sort: {
        openTime: 1,
      },
    },

    // Group candles by hour
    {
      $group: {
        _id: {
          $dateTrunc: {
            date: "$openTime",
            unit: "hour",
          },
        },

        o: { $first: "$o" },
        h: { $max: "$h" },
        l: { $min: "$l" },
        c: { $last: "$c" },
        v: { $sum: "$v" },
        n: { $sum: 1 },
      },
    },

    // Keep only nearly complete hours
    {
      $match: {
        n: { $gte: 55 },
      },
    },

    // Reshape the output
    {
      $project: {
        _id: 0,
        symbol: { $literal: symbol },
        interval: { $literal: "1h" },
        openTime: "$_id",
        o: 1,
        h: 1,
        l: 1,
        c: 1,
        v: 1,
      },
    },

    // Save results into candles collection
    {
      $merge: {
        into: "candles",
        on: ["symbol", "interval", "openTime"],
        whenMatched: "replace",
        whenNotMatched: "insert",
      },
    },
  ]);
}

// Roll up the last 48 completed hours for every coin.

export async function rollupAll(lookbackHours = 48) {
  const to = floorToHour(Date.now());

  const from = to - lookbackHours * HOUR;

  for (const symbol of SYMBOLS) {
    await rollupHourly({
      symbol,
      from,
      to,
    });
  }
}
