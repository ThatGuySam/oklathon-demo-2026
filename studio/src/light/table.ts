// Prints the evening table: bun studio/src/light/table.ts
import { sunPosition, sunTimes, verdict, wallLux } from "./index";
import { exampleConditions, exampleRow } from "./example";

console.log(exampleConditions.date, sunTimes(exampleConditions.date));
console.log("time | sun elevation | front wall lux | one | two | three");
for (let hour = 17; hour <= 23; hour++) {
  const conditions = { ...exampleConditions, time: `${hour}:00` };
  const cells = [1, 2, 3].map((count) => {
    const { contrast, rating } = verdict(conditions, "front", exampleRow(count));
    return `${rating} (${contrast.toFixed(1)}:1)`;
  });
  const { elevation } = sunPosition(conditions.date, conditions.time);
  console.log([conditions.time, elevation.toFixed(1), wallLux(conditions, "front").total.toFixed(1), ...cells].join(" | "));
}
for (const count of [1, 2, 3]) {
  console.log(`${count}: good from ${verdict(exampleConditions, "front", exampleRow(count)).earliestGood ?? "never"}`);
}
