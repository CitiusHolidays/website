const ROWS = '<p style="height:1200px">Rows</p>';
const BAR = '<div style="position:fixed;inset:auto 0 0 0;height:60px;background:#fff">Bar</div>';
/** Without a file a picture is drawn as small as its words. */
const PICTURE = "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>";
const clip = "overflow:hidden;white-space:nowrap";

/** As wide as a phone leaves it, and it cuts off what does not fit. */
const card = (inner: string) => `<div style="margin:16px;overflow:hidden">${inner}</div>`;

/** Each page is drawn wrongly in one way, and the second text is what the rules have to call it. */
export const FAULTS = {
  "a button cut off with an icon beside its words": [
    `<nav><button style="display:flex;width:40px;height:44px;${clip}"><svg width="17" height="17" style="flex:none"></svg><span>Journeys</span></button></nav>`,
    'cut off: button "Journeys"',
  ],
  "a button cut off without an ellipsis": [
    `<button style="width:40px;height:44px;${clip}">Save the note</button>`,
    'cut off: button "Save the note"',
  ],
  "a button that a layer over its form covers": [
    '<form role="dialog" style="position:relative;padding:20px"><button style="height:44px">Save</button><div style="position:absolute;inset:0;z-index:5"></div></form>',
    'covered: button "Save"',
  ],
  "a button under the bar at the foot": [
    `${ROWS}<button style="height:44px">Save</button>${BAR}`,
    'covered: button "Save"',
  ],
  "a button wholly outside the box that clips it": [
    '<div style="display:flex;width:70px;overflow:hidden"><button style="flex:none;width:70px;height:44px">More</button><button style="flex:none;width:150px;height:44px">Add Traveller</button></div>',
    'covered: button "Add Traveller"',
  ],
  "a heading over other words in a list that scrolls by itself": [
    `<div style="height:300px;overflow-y:auto">${ROWS}<h2 style="margin:0 0 -20px;font-size:24px">Departures</h2><p style="margin:0">Next on 10 December</p></div>`,
    'overlap: h2 "Departures"',
  ],
  "a heading over the words below it": [
    '<h2 style="margin:0 0 -20px;font-size:24px">Departures</h2><p style="margin:0">Next on 10 December</p>',
    'overlap: h2 "Departures"',
  ],
  "a heading over the words below it, far down the page": [
    `${ROWS}<h2 style="margin:0 0 -20px;font-size:24px">Departures</h2><p style="margin:0">Next on 10 December</p>`,
    'overlap: h2 "Departures"',
  ],
  "a label longer than its place in the bar": [
    '<nav style="display:flex"><a href="/a" style="flex:none;width:70px;height:48px"><span style="white-space:nowrap">Employees on leave</span></a></nav>',
    'cut off: a "Employees on leave"',
  ],
  "a line cut off at the foot": [
    '<h2 style="height:14px;overflow:hidden;font-size:24px;line-height:30px;margin:0">Finance</h2>',
    'cut off: h2 "Finance"',
  ],
  "a page that scrolls sideways": [
    '<div style="width:600px;height:20px;background:#ddd"></div>',
    "too wide: body",
  ],
  "a picture wider than a page that is clipped": [
    `<style>html{overflow-x:clip}</style><img alt="Map" width="700" height="50" src="${PICTURE}">`,
    'outside: img "Map"',
  ],
  "a shortened heading": [
    `<h2 style="width:90px;text-overflow:ellipsis;${clip}">Confirmed orders</h2>`,
    'cut off: h2 "Confirmed orders"',
  ],
  "a table that is clipped and does not scroll": [
    '<div style="overflow-x:clip"><table style="width:700px"><tr><td>One</td><td style="text-align:right">Balance INR 0</td></tr></table></div>',
    'outside: td "Balance INR 0"',
  ],
  "a window wider than the screen": [
    '<div style="overflow:clip;width:100%"><div role="dialog" style="width:470px"><p style="text-align:right">1 of 2</p></div></div>',
    'outside: p "0 of 0"',
  ],
  "an amount at the far end of a row that its card cuts off": [
    card(
      '<p style="width:640px;display:flex;justify-content:space-between"><span>Balance</span><span>INR 3,500</span></p>'
    ),
    'unseen: span "INR 0,0"',
  ],
  "the last column of a table that its card cuts off": [
    card(
      '<table style="width:640px"><tr><td>Balance</td><td style="text-align:right">INR 3,500</td></tr></table>'
    ),
    'unseen: td "INR 0,0"',
  ],
  "two small buttons side by side": [
    '<button style="width:14px;height:14px;padding:0" aria-label="Next"></button><button style="width:14px;height:14px;padding:0" aria-label="Close"></button>',
    'small target: button "Next"',
  ],
  "words behind a block": [
    '<div style="position:relative"><h2>Departures</h2><div style="position:absolute;inset:0;background:#ddd"></div></div>',
    'unseen: h2 "Departures"',
  ],
  "words behind a block of their own paragraph": [
    '<p style="position:relative">Book one service<span style="position:absolute;inset:0;background:#fff"></span></p>',
    'unseen: p "Book one service"',
  ],
  "words behind a block that lets presses through, far down the page": [
    `${ROWS}<div style="position:relative"><h2>Departures</h2><div style="position:absolute;inset:0;background:#ddd;pointer-events:none"></div></div>`,
    'unseen: h2 "Departures"',
  ],
  "words in no colour": [
    '<h2 style="color:transparent">Departures</h2>',
    'unseen: h2 "Departures"',
  ],
  "words in the colour of the page": [
    '<div style="background:oklch(1 0 0)"><h2 style="color:#fff">Departures</h2></div>',
    'unseen: h2 "Departures"',
  ],
} satisfies Record<string, [string, string]>;

export const SOUND = `
  <a href="#main" style="position:absolute;top:-60px">Skip to main content</a>
  <h1>Finance</h1>
  <p style="width:200px;text-overflow:ellipsis;${clip}">A long note that may end in an ellipsis on a list</p>
  <p>Read the <a href="/policies">billing policy</a> and the <a href="/privacy">privacy policy</a> first.</p>
  <div style="overflow-x:auto"><table style="width:900px"><tr><td>One</td><td style="text-align:right">Two</td></tr></table></div>
  <span style="position:absolute;width:1px;height:1px;overflow:hidden">Only for a screen reader, however long it is</span>
  <h2 style="background:linear-gradient(red,blue);background-clip:text;-webkit-text-fill-color:transparent">Sacred Bharat</h2>
  <div style="position:relative;height:60px;background:#024"><p style="position:absolute;color:#fff">White on a picture</p></div>
  <div style="overflow:hidden;width:100%"><img alt="A hill" width="600" height="20" src="${PICTURE}" style="margin-left:-105px;max-width:none"></div>
  <div style="position:relative"><b>Client</b><b aria-hidden="true" style="position:absolute;left:0;top:0">Client</b></div>
  <section style="position:relative;background:#012;height:90px"><div style="position:absolute;inset:10px;background:#fff"></div><h2 style="position:relative;color:#012">On a sheet of paper</h2></section>
  <section style="background:#012"><style>.sheet{position:relative;isolation:isolate}.sheet::before{content:"";position:absolute;inset:0;z-index:-1;background:#fff}</style><h2 class="sheet" style="color:#012">On another sheet</h2></section>
  <div style="position:sticky;top:0;height:40px;background:#fff">Filters</div>
  ${ROWS}<p>The last row</p><button style="height:44px;margin-bottom:80px">Save</button>${BAR}`;
