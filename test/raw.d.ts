// Vite's ?raw import gives a file's text. Used to load seeds/ into the test database.
declare module "*?raw" {
  const text: string;
  export default text;
}
