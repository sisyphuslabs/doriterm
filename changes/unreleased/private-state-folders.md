### Security

- On every system, an assistant's file commands stay out of the state folders of the host and of herdr-core, in every
  spelling of the path.
- An assistant neither reads nor writes the documents of your mesh, its joins and its invites. `["mesh","status"]` lists the
  members and the waiting joins.
- On Windows the host keeps one copy of its log of remote calls at the first start.
