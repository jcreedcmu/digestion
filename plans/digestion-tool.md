status: not implemented

Detailed plans:

- `data-format.md`: the files the backend produces and the frontend reads, with their schemas.
- `frontend.md`: the web application, its query module and command-line access.
- `fake-data.md`: a generator of realistic fake data, for building the frontend before the backend exists.

## general design

The main goal is to facilitate *specification review* and *understanding* of large Lean developments.

A human reader should be able to, through the tool, better understand theorem statements and definitions, and how the overall development is structured.

The proposed design is to split the system into a frontend and a backend.

The backend computes some data D from a Lean development L. We imagine D is a collection of per-module and index html pages together with some structured database with indexes.

The frontend accesses D, possibly over a network connection, and displays relevant data in order to let a user explore, browse, read, and understand it.

Non-goal: links to external informal texts
Non-goal: comments/collaboration

## content and features

It is a non-goal for this iteration of this tool to present detailed proofs. Therefore interactive proof state display is out of scope. The purpose of this being a non-goal is to limit how much data needs to be precomputed and stored in D.

Required features:

- Displaying types of identifiers
- Bidirectional querying of the dependency graph, i.e. jump-to-def and find-references
- Bidirectional navigation between source code and presentation
- Raw source search
- Docstring search (incl. quality-of-life features already in verso status quo, like stemming, stopwords, etc.)
- Identifier search (desirable to have some form of typo repair)
- Type-based search (perhaps similar to loogle)
- Understand dependency closure of important statements/definitions
- Integration with Verso documents possible: external documents can link deeply into the exploration

Not required features, but listed in the interest of sketching possibilities to keep in mind for the design of D:

- Comparison/diffing of definitions
- Vector embedding-based search
- Clustering of similar theorems/definitions into groups
- Store and display metadata about the role of theorems, examples for understanding. For example, “api tests”, applications of theorems, positive and negative examples that persuade that the theorem is the intended one.
- When development proves propositions equal, notice this and search up to equivalence.

## presentation

It is a working assumption that D can be hosted as a static website without a dynamic server component.

Supporting browsers with javascript disabled is a non-goal

SEO is a non-goal (i.e. designing it as a javascript-managed single-page application as opposed to purely static no-javascript html is acceptable)

All frontend features should be supported by an interface that can in principle be accessed programmatically by other tools, from an agent, etc. This would enable "bidirectional navigation between source code and presentation" to be more useful despite "storing proof states not a goal". The web frontend wouldn't support exploring proof states, but your own
  copy of vscode or workbench could, and programmatic access to "what is the source position corresponding to this
  statement explanation" would allow that.

## efficiency

\- It is a requirement that computing D from a fresh checkout of L can be achieved within a wall-clock time
  within a reasonable overhead with respect to wall-clock time that it takes to fully build L.
  That is: if L is structured in such a way that we can deploy lots of concurrent compute to elaborate it efficiently,
  we should also be able to deploy those same resources to compute D efficiently.
\- Incrementality is highly desirable: it should be as cheap as reasonable, without sacrificing other goals, to rerun generation of D.
\- If D lies across a network configuration, the user must be able to make queries without downloading all of D. They should be able to download "only the parts they need" for particular information requests.


## organizational

\- It would be preferable if we don't need to require coordination on, e.g. asking Sebastian to implement compiler plugins. The motivation *for* changes to Lean core is hypothetically to improve performance by a constant factor by not retraversing lean source or oleans.

Open questions

What are popular ways to host, do they support range requests?

- Apache
- Nginx
- Github pages
- Netlify
- Cloudflare static hosting

The robot says yes, and that caching works fine, but also spreading data across files might be a viable alternative.
