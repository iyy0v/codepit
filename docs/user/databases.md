# Databases

Codepit can connect to a project's PostgreSQL, MongoDB and Redis databases: browse and edit data, run queries, look at the structure and let agents help. It works in the desktop and web apps.

Open a workspace, then **Databases** in the tool rail on the right.

## Connect

Codepit looks through the project's `.env` files and this machine's Docker containers, and lists what it finds. Click **Add** to use one.

- It reads URLs such as `DATABASE_URL`, and groups such as `DB_HOST`, `DB_PORT` and `DB_PASSWORD`. Files named example, sample or template are skipped.
- A container works even when it publishes no port. A Compose service name in a `.env` file, such as `db`, leads to that project's container.
- The address and password are read again on every connect, so a changed `.env` or a restarted container needs nothing from you.

Use **Add by hand** for anything else. Paste a connection URL to fill in the form.

- **VPN**: a database that isn't on this machine is reached through the [VPN of its project](./project-vpns.md).
- **SSH**: enter `user@server`, or a name from your `~/.ssh/config`. It uses your own keys and never asks for a password, so connect once in a terminal first.
- **Encryption**: "On" encrypts the connection. "On, and check the certificate" also makes sure that it is the right server.

Passwords you type are saved unencrypted on the machine running Codepit, readable only by your account.

## What protects your data

Each connection is marked development, staging or production. Codepit guesses this from the file and host names. Check the guess, and change it under **Edit**.

| Used for    | Writing                                                        |
| ----------- | -------------------------------------------------------------- |
| Development | Always allowed.                                                |
| Staging     | Locked. Unlock it for 15 minutes with the lock button.         |
| Production  | Locked. To unlock it for 15 minutes, type the database's name. |

Statements that can destroy a lot, such as `DELETE` without `WHERE` or `DROP TABLE`, always ask first. On production they want the name again.

While a PostgreSQL connection is locked, its queries run in read-only transactions, which the server enforces. A function that reaches outside the database, such as one that sends a request, can still do so. For MongoDB and Redis, Codepit checks the commands itself.

## Work with data

- **Tables** load as you scroll. Click a header to sort, and shift-click to sort by several columns. Filter with conditions or your own SQL. The arrow in a foreign key's cell opens the row it points to.
- **Edit** by typing in a cell. Backspace sets it to null. Nothing is saved until you review the SQL. If someone else changed the same value meanwhile, nothing is saved.
- **Row details** shows long values in full and lists the rows elsewhere that point to this one.
- **Collections** show documents, or a table of their fields.
- **Keys** shows Redis keys with their expiry times, and a console.
- **Import** takes CSV or JSON. If one row fails, none is added. **Export** saves every row that matches, not only those on screen.

## Queries

Ctrl+Enter runs the selection, or the statement under the cursor. Ctrl+Shift+Enter runs everything, and Ctrl+S saves the query for this connection. Queries of one tab share a session, so `BEGIN` in one run lasts until you commit or roll back. A connection that goes unused for 30 minutes is closed, and an open transaction is rolled back.

**Explain** shows a PostgreSQL query's steps and where the time goes. Any result can be shown as a chart.

MongoDB queries are written as in its shell, such as `db.users.find({ age: { $gt: 30 } })`. Only values are understood, not JavaScript. Redis queries are one command on each line.

History keeps the last 300 queries of each connection. Statements that set a password are left out.

## Structure and care

- **Structure** changes columns and indexes, and shows the SQL before it runs.
- **Diagram** draws the tables and how they are linked.
- **Compare** lists what one PostgreSQL database needs to match another. It covers tables, columns, indexes and foreign keys, not views, functions or triggers. Whatever would delete something starts unchecked.
- **Activity** shows running queries, locks, slow queries, table sizes and unused indexes. Slow queries need the `pg_stat_statements` extension.
- **Backups** are files on the machine running Codepit, and the list shows where. PostgreSQL needs `pg_dump` and `pg_restore`, from its container or from this machine in a version at least as new as the server. A PostgreSQL or MongoDB restore replaces the tables or collections in the backup and leaves others alone. A Redis restore overwrites the keys in the backup.

## Point an agent at something

You don't need to copy or describe what you see. **Add to chat** puts a reference in the message box of the workspace's agent, the one you used last. If there is none, a new one opens.

- **Cells**: right-click for the value, the row or its column. Select several rows to add them together. Ctrl+Enter adds the selected rows.
- **Tables, schemas and saved queries**: right-click them in the panel or the diagram.
- **Everything else**: the speech bubble button is on query results, errors, plans, documents, keys, comparisons, and on each line of a report, such as a slow query or a lock.
- **From the message box**: type `@` and a table's name, or `@orders.status` for a column. This finds databases that are connected or that you opened before.

Click a reference to see exactly what the agent gets. It is a copy from the moment you picked it, long ones are cut off, and it is sent to the agent's AI provider with your message. This works even when agents can't use the connection by themselves.

## Agents

Agents can't use a connection until you let them. Under **Edit**, choose:

- **Can read**: they see the structure and run queries that only read.
- **Can read, and ask you before each change**: a change waits in the Databases panel with its SQL and the agent's reason, until you run or refuse it.

An agent only sees the databases of its own project. What it reads is sent to its AI provider, so think twice before you share a database with personal data.

This covers Codepit's own database tools. An agent with a terminal can still read a password in your project and connect by itself. The only firm protection is an account that can't write. The connection's settings have the SQL to make one for PostgreSQL.
