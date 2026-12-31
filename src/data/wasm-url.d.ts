/** Vite ?url 资源导入（工程未引入 vite/client 类型时的最小声明）。 */
declare module '*.wasm?url' {
  const src: string;
  export default src;
}
