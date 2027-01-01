import type { ESTree } from "@oxlint/plugins";
import { GUARDS_PAGE, guardRule } from "../shared/allowances.ts";
import { type AstNode, staticText, walk } from "../shared/ast.ts";

/** The same fault as `no-self-container-query` of @interfere/landmines, without its six packages. */
const CONTAINER = /^@container(?:-size)?(?:\/([\w-]+))?$/;
/** `@md:` and `@max-md/name:` at the start of a class. `*:` and `[&_p]:` before it speak of children. */
const QUERY = /^@(?!container)[\w-]+(?:\[[^\]]*\])?(?:\/([\w-]+))?:/;

export const ownContainerRule = guardRule(
  {
    docs: { description: "An element does not ask for its own width." },
    messages: {
      own: "`{{query}}` never looks at the @container on this same element, only at one around it, so the wide layout may never come. Move `@container` to an element around this one. See {{page}}, `{{guard}}`.",
    },
    type: "problem",
  },
  (path) => path.startsWith("src/"),
  ({ context, report }) => {
    /** Every piece of text in the class, as `cn("a", wide && "b")` holds two. */
    function classesIn(value: AstNode) {
      const classes: string[] = [];
      walk(context.sourceCode, value, (node) => {
        if (node.type === "TemplateElement") {
          classes.push(...(node.value.cooked ?? "").split(/\s+/));
        } else if (node.type === "Literal" || node.type === "Identifier") {
          classes.push(...(staticText(context.sourceCode, node) ?? "").split(/\s+/));
        }
        return true;
      });
      return classes;
    }
    const classesOf = (element: ESTree.JSXOpeningElement) =>
      element.attributes.flatMap((item) =>
        item.type === "JSXAttribute" &&
        item.name.type === "JSXIdentifier" &&
        item.name.name === "className" &&
        item.value
          ? classesIn(item.value)
          : []
      );
    /** With a container around it in the same file, the element asks for that one's width. */
    function isInsideContainer(element: AstNode) {
      let around = element.parent?.parent;
      while (around) {
        if (
          around.type === "JSXElement" &&
          classesOf(around.openingElement).some((name) => CONTAINER.test(name))
        ) {
          return true;
        }
        around = around.parent;
      }
      return false;
    }
    return {
      JSXOpeningElement(node) {
        const classes = classesOf(node);
        const containers = classes.flatMap((name) => {
          const found = CONTAINER.exec(name);
          return found ? [found[1]] : [];
        });
        const query = classes.find((name) => {
          const found = QUERY.exec(name);
          return found && containers.some((container) => !found[1] || found[1] === container);
        });
        if (query && !isInsideContainer(node)) {
          report({ data: { page: GUARDS_PAGE, query }, guard: "own-container", messageId: "own", node });
        }
      },
    };
  }
);
