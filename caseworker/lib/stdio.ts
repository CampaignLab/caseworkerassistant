import { stdin } from "process";

/**
 * Check if input is provided via standard input.
 */
const inputExists = !process.stdin.isTTY;

/**
 * Read input from stdin until EOF.
 *
 * @returns
 *   A promise that resolves to the input string.
 * @example
 *   await readInput();
 */
async function readInput(): Promise<string> {
  return new Promise<string>((resolve) => {
    let input = "";
    stdin.setEncoding("utf8");
    stdin.on("data", (chunk) => {
      input += chunk;
    });
    stdin.on("end", () => {
      resolve(input);
    });
  });
}

export { inputExists, readInput };
