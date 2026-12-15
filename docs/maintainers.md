# Issue triage

Use the existing GitHub labels for issue types and invitations. Add a status
when it helps contributors see the next step. Replace it when that step changes.

| Purpose    | Label              | When to use it                                                                    |
| ---------- | ------------------ | --------------------------------------------------------------------------------- |
| Type       | `bug`              | Runtime behavior or types differ from the expected result.                        |
| Type       | `enhancement`      | Someone proposes a feature or API change.                                         |
| Type       | `documentation`    | A guide, example or JSDoc needs work.                                             |
| Type       | `question`         | Someone needs help using the library.                                             |
| Status     | `needs-info`       | Ask for the specific detail needed to proceed.                                    |
| Status     | `accepted`         | The scope is agreed and work can start.                                           |
| Status     | `blocked`          | Name the dependency or decision holding up the work.                              |
| Invitation | `good first issue` | A newcomer can start with a file, an example, a test command and a clear outcome. |
| Invitation | `help wanted`      | Contributions are welcome, even if the task needs prior experience.               |

When filtering by area helps, use the label for the affected directory under [src](../src/).

| Area                     | Labels                                                 |
| ------------------------ | ------------------------------------------------------ |
| Data structures          | `area/array`, `area/collections`, `area/object`        |
| Numbers                  | `area/decimal`, `area/number`, `area/random`           |
| Text and identifiers     | `area/encoding`, `area/hash`, `area/id`, `area/string` |
| Functions and predicates | `area/async`, `area/function`, `area/is`               |
| Dates                    | `area/date`                                            |
| Shared internals         | `area/internal`                                        |
