// Adapted React Email component examples; notice in docs/licenses/react-email-components.txt.
import { Body, Head, Heading, Html, Img, Link, Preview, Text } from "@react-email/components";
import { render, toPlainText } from "@react-email/render";
import type { CSSProperties, ReactNode } from "react";

export interface TransactionalEmailContent {
  action: { href: string; label: string };
  context: string;
  details?: { title: string; rows: Array<{ label: string; value: string }> } | null;
  footer: string;
  greeting?: string;
  message?: { label: string; value: string };
  paragraphs: string[];
  title: string;
}

/** The public site's colours (`--color-public-*` in src/app/globals.css) as the hex mail apps need. */
const colors = {
  beige: "#F3EEE4",
  blue: "#102A83",
  card: "#FFFFFF",
  ink: "#0F172A",
  line: "#E2E8F0",
  muted: "#51607A",
  night: "#0B1026",
  orange: "#F7941D",
  paper: "#FDFBF7",
};
const FONT = "Arial, Helvetica, sans-serif";

/**
 * Emails already sent load their pictures from these addresses, `citius-logo-v1.jpg` among them. Keep
 * every file in public/images/email, and give a changed picture a new name.
 */
const EMAIL_PICTURES = "https://www.citiusholidays.com/images/email";
export const EMAIL_LOGO_URL = `${EMAIL_PICTURES}/citius-logo-on-blue-v1.png`;
export const EMAIL_TRAVEL_ART_URL = `${EMAIL_PICTURES}/planes-and-passport-v1.png`;

/**
 * Apple Mail and phones read this block. Without it an email keeps its light colours and its wide
 * margins. Gmail and Outlook choose dark colours of their own.
 */
const HEAD_CSS = `
@media (max-width:480px){
.edge{padding-left:20px!important;padding-right:20px!important}
.first{padding-left:12px!important}
.last{padding-right:12px!important}
.title{font-size:28px!important;line-height:34px!important}
}
@media (prefers-color-scheme:dark){
body,.page{background-color:#0B1026!important}
.card{background-color:#151B36!important}
.details{background-color:#1B2243!important;border-color:#2C3558!important}
.row{border-color:#2C3558!important}
.ink{color:#F4F1EA!important}
.muted{color:#B4BDD1!important}
}`;
/**
 * Outlook on Windows knows no max-width, so it gets a table 600 wide around the email. Each half
 * closes the element that carries the comment and opens it again, so the tags still pair up.
 */
const OUTLOOK_TABLE_START =
  '<!--[if mso]></div><table align="center" border="0" cellpadding="0" cellspacing="0" role="presentation" width="600"><tr><td><div><![endif]-->';
const OUTLOOK_TABLE_END = "<!--[if mso]></div></td></tr></table><div><![endif]-->";

const breakAnywhere: CSSProperties = { overflowWrap: "anywhere", wordBreak: "break-word" };
const paragraph: CSSProperties = {
  color: colors.ink,
  fontFamily: FONT,
  fontSize: "16px",
  lineHeight: "25px",
  margin: "0 0 14px",
  ...breakAnywhere,
};
const small: CSSProperties = {
  color: colors.muted,
  fontFamily: FONT,
  fontSize: "13px",
  lineHeight: "20px",
  margin: 0,
  ...breakAnywhere,
};

const LINE_BREAK = /[\r\n]/;

function emailActionHref(href: string) {
  const url = new URL(href);
  if (
    LINE_BREAK.test(href) ||
    url.username ||
    url.password ||
    !["http:", "https:", "mailto:"].includes(url.protocol) ||
    (url.protocol === "mailto:" &&
      (url.search ||
        url.hash ||
        !url.pathname ||
        LINE_BREAK.test(decodeURIComponent(url.pathname))))
  ) {
    throw new Error("Invalid transactional email action URL");
  }
  return href;
}

/** Outlook reads the attribute and every other mail app the style. */
function ground(color: string) {
  return { bgcolor: color, style: { backgroundColor: color } };
}

function LayoutTable({
  center = false,
  children,
  className,
  color,
  style,
}: {
  center?: boolean;
  children: ReactNode;
  className?: string;
  color?: string;
  style?: CSSProperties;
}) {
  const fill = color ? ground(color) : { style: {} };
  return (
    <table
      {...fill}
      align={center ? "center" : undefined}
      border={0}
      cellPadding="0"
      cellSpacing="0"
      className={className}
      role="presentation"
      style={{
        borderCollapse: "separate",
        borderSpacing: 0,
        ...fill.style,
        ...(center ? { margin: "0 auto" } : { width: "100%" }),
        ...style,
      }}
      width={center ? undefined : "100%"}
    >
      <tbody>{children}</tbody>
    </table>
  );
}

/** Only the whole line `buildRevisionNotificationBody` writes, so typed words never match. */
const CHANGES =
  /^(\S+ needs a revised proposal\.) (Destination: [^→\n]+ → )([^→\n]+)\. (Travel dates: [^→\n]+ → )((?:\d\d\/\d\d\/\d{4}|Not set)(?: – \d\d\/\d\d\/\d{4})?)\.$/;

function Change({ after, before, now }: { after: string; before: string; now: string }) {
  return (
    <span style={{ display: "block", paddingTop: "8px" }}>
      <span className="muted" style={{ color: colors.muted }}>
        {before}
      </span>
      <strong>{now}</strong>
      {after}
    </span>
  );
}

/**
 * The staff notice about a changed trip keeps its words, but each change gets a line of its own and
 * the new value is bold. A mail app that ignores display:block shows the plain sentence.
 */
function Sentence({ value }: { value: string }) {
  const [, opening, oldPlace, newPlace, oldDates, newDates] = CHANGES.exec(value) ?? [];
  if (!(opening && oldPlace && newPlace && oldDates && newDates)) {
    return value;
  }
  return (
    <>
      {opening} <Change after=". " before={oldPlace} now={newPlace} />
      <Change after="." before={oldDates} now={newDates} />
    </>
  );
}

function Subheading({ children }: { children: string }) {
  return (
    <Heading
      as="h2"
      className="ink"
      style={{
        color: colors.night,
        fontFamily: FONT,
        fontSize: "17px",
        fontWeight: 700,
        lineHeight: "24px",
        margin: 0,
        ...breakAnywhere,
      }}
    >
      {children}
    </Heading>
  );
}

function EmailDetails({ details }: Pick<TransactionalEmailContent, "details">) {
  const rows = details?.rows.filter((row) => row.value.trim());
  if (!(details && rows?.length)) {
    return null;
  }
  const cell: CSSProperties = {
    borderTop: `1px solid ${colors.line}`,
    fontSize: "15px",
    lineHeight: "20px",
    margin: 0,
    verticalAlign: "top",
  };
  return (
    <LayoutTable
      className="details"
      color={colors.paper}
      style={{ border: `1px solid ${colors.line}`, borderRadius: "16px", margin: "22px 0 28px" }}
    >
      <tr>
        <td className="first" style={{ padding: "18px 20px 14px" }}>
          <Subheading>{details.title}</Subheading>
        </td>
      </tr>
      <tr>
        <td style={{ padding: "0 0 6px" }}>
          <table
            border={0}
            cellPadding="0"
            cellSpacing="0"
            data-text-format="dataTable"
            role="presentation"
            style={{
              borderCollapse: "separate",
              borderSpacing: 0,
              tableLayout: "fixed",
              width: "100%",
            }}
            width="100%"
          >
            <tbody>
              {rows.map((row) => (
                <tr key={row.label}>
                  <td
                    className="muted row first"
                    style={{ ...small, ...cell, padding: "10px 12px 10px 20px", width: "34%" }}
                    width="34%"
                  >
                    {row.label}
                  </td>
                  <td
                    className="ink row last"
                    style={{
                      ...paragraph,
                      ...cell,
                      padding: "10px 20px 10px 0",
                      whiteSpace: "pre-wrap",
                    }}
                  >
                    {row.value}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </td>
      </tr>
    </LayoutTable>
  );
}

/** The colour is on the cell and the padding on the link, so all 48 pixels can be pressed. */
function EmailAction({ href, label }: TransactionalEmailContent["action"]) {
  const fill = ground(colors.orange);
  const cellStyle: CSSProperties & { msoPaddingAlt: string } = {
    ...fill.style,
    borderRadius: "28px",
    msoPaddingAlt: "14px 28px",
    textAlign: "center",
  };
  return (
    <LayoutTable center>
      <tr>
        <td {...fill} align="center" style={cellStyle}>
          <Link
            href={href}
            style={{
              color: colors.night,
              display: "block",
              fontFamily: FONT,
              fontSize: "16px",
              fontWeight: 700,
              lineHeight: "20px",
              padding: "14px 28px",
              textDecoration: "none",
            }}
          >
            {label}
          </Link>
        </td>
      </tr>
    </LayoutTable>
  );
}

/** The site's blue cover. Planes and a passport join it on what a customer gets about their trip. */
function EmailCover({ travels, title }: { travels: boolean; title: string }) {
  const fill = ground(colors.blue);
  return (
    <td
      {...fill}
      align="center"
      style={{
        ...fill.style,
        borderRadius: "20px 20px 0 0",
        padding: travels ? "22px 0 0" : "22px 0 38px",
      }}
    >
      <LayoutTable center>
        <tr>
          <td>
            <Img
              alt="Citius Holidays"
              data-skip-in-text="true"
              height="60"
              src={EMAIL_LOGO_URL}
              style={{
                backgroundColor: colors.blue,
                color: "#FFFFFF",
                display: "block",
                fontFamily: FONT,
                fontSize: "14px",
                fontWeight: 700,
                lineHeight: "60px",
                textAlign: "center",
              }}
              width="132"
            />
          </td>
        </tr>
      </LayoutTable>
      <LayoutTable>
        <tr>
          <td
            align="center"
            className="edge"
            style={{ padding: travels ? "18px 32px 22px" : "14px 32px 0", textAlign: "center" }}
          >
            <Heading
              as="h1"
              className="title"
              style={{
                color: "#FFFFFF",
                fontFamily: FONT,
                fontSize: "32px",
                fontWeight: 700,
                letterSpacing: "-0.02em",
                lineHeight: "39px",
                margin: 0,
                textAlign: "center",
                ...breakAnywhere,
              }}
            >
              {title}
            </Heading>
          </td>
        </tr>
      </LayoutTable>
      {travels ? (
        <Img
          alt=""
          data-skip-in-text="true"
          height="176"
          src={EMAIL_TRAVEL_ART_URL}
          style={{ display: "block", height: "auto", maxWidth: "600px", width: "100%" }}
          width="600"
        />
      ) : null}
    </td>
  );
}

function OutlookOnly({ comment }: { comment: string }) {
  // biome-ignore lint/security/noDangerouslySetInnerHtml: two fixed comments, which JSX cannot write.
  return <div dangerouslySetInnerHTML={{ __html: comment }} data-skip-in-text="true" />;
}

export function CitiusTransactionalEmail(content: TransactionalEmailContent) {
  const href = emailActionHref(content.action.href);
  const isReply = href.startsWith("mailto:");
  const hasDetails = content.details?.rows.some((row) => row.value.trim());
  const card = ground(colors.card);
  return (
    <Html lang="en">
      <Head>
        <meta content="light dark" name="color-scheme" />
        <meta content="light dark" name="supported-color-schemes" />
        <style>{HEAD_CSS}</style>
      </Head>
      <Preview>{`${content.context}: ${content.title}`}</Preview>
      <Body
        lang="en"
        style={{ backgroundColor: colors.beige, fontFamily: FONT, margin: 0, padding: 0 }}
      >
        <LayoutTable className="page" color={colors.beige}>
          <tr>
            <td align="center" style={{ padding: "24px 12px" }}>
              <OutlookOnly comment={OUTLOOK_TABLE_START} />
              <LayoutTable
                className="sheet"
                style={{ margin: "0 auto", maxWidth: "600px", textAlign: "left" }}
              >
                <tr>
                  <EmailCover
                    // Trip invites and booking emails carry the brand; staff and sign-in emails do not.
                    title={content.title}
                    travels={content.context.startsWith("Citius Holidays")}
                  />
                </tr>
                <tr>
                  <td
                    {...card}
                    className="card edge"
                    style={{
                      ...card.style,
                      borderRadius: "0 0 20px 20px",
                      padding: "32px 32px 34px",
                    }}
                  >
                    {content.greeting ? (
                      <Text className="ink" style={paragraph}>
                        Hi {content.greeting},
                      </Text>
                    ) : null}
                    {content.paragraphs.map((text) => (
                      <Text
                        className="ink"
                        key={text}
                        style={{ ...paragraph, whiteSpace: "pre-wrap" }}
                      >
                        <Sentence value={text} />
                      </Text>
                    ))}
                    <EmailDetails details={content.details} />
                    {content.message ? (
                      <>
                        <Subheading>{content.message.label}</Subheading>
                        <Text
                          className="ink"
                          style={{ ...paragraph, margin: "8px 0 24px", whiteSpace: "pre-wrap" }}
                        >
                          {content.message.value}
                        </Text>
                      </>
                    ) : null}
                    <LayoutTable>
                      <tr>
                        <td align="center" style={{ paddingTop: hasDetails ? 0 : "10px" }}>
                          <EmailAction href={href} label={content.action.label} />
                        </td>
                      </tr>
                    </LayoutTable>
                    {isReply ? null : (
                      <div
                        data-skip-in-text="true"
                        style={{ paddingTop: "14px", textAlign: "center" }}
                      >
                        <Text className="muted" style={small}>
                          Or{" "}
                          <Link
                            className="muted"
                            href={href}
                            style={{ color: colors.muted, textDecoration: "underline" }}
                          >
                            use the direct link
                          </Link>
                          .
                        </Text>
                      </div>
                    )}
                  </td>
                </tr>
                <tr>
                  <td className="edge" style={{ padding: "22px 32px 12px" }}>
                    <Text className="muted" style={{ ...small, textAlign: "center" }}>
                      {content.footer}
                    </Text>
                  </td>
                </tr>
              </LayoutTable>
              <OutlookOnly comment={OUTLOOK_TABLE_END} />
            </td>
          </tr>
        </LayoutTable>
      </Body>
    </Html>
  );
}

export async function renderTransactionalEmail(content: TransactionalEmailContent) {
  const html = await render(<CitiusTransactionalEmail {...content} />);
  return {
    html,
    text: toPlainText(html, {
      selectors: [
        { options: { uppercase: false }, selector: "h1" },
        { options: { uppercase: false }, selector: "h2" },
      ],
      wordwrap: 78,
    }),
  };
}
