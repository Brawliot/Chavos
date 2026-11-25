// shared/ no carga tipos de DOM ni de Node, pero structuredClone existe en ambos entornos.
declare function structuredClone<T>(value: T): T;
