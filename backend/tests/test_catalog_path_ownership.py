from sqlalchemy import event

from app import models as m
from app.api.routes.catalog import get_topic, learning_catalog
from app.api.routes.content import list_admin_paths


def _orphan_published_path(db):
    db.add(m.Provider(id="azure", slug="azure", name="Microsoft Azure"))
    db.flush()
    path = m.CertificationPath(
        id="unlinked-path",
        slug="unlinked-path",
        provider_id="azure",
        name="Unlinked course",
        level="Beginner",
        description="A published path without an admin-managed certificate.",
        estimated_hours=2,
        position=0,
        is_published=True,
    )
    db.add(path)
    topic = m.Topic(
        id="unlinked-topic",
        slug="unlinked-topic",
        title="Unlinked topic",
        duration_minutes=10,
        summary="Topic summary",
        example="Topic example",
        simple_explanation="Simple explanation",
        simple_example="Simple example",
    )
    db.add(topic)
    db.flush()
    db.add(m.PathTopic(path_id=path.id, topic_id=topic.id, position=0))
    db.commit()
    return path


def test_learner_catalog_hides_published_paths_without_a_certificate(db_factory):
    with db_factory() as db:
        _orphan_published_path(db)

        result = learning_catalog(db=db)

        assert result["paths"] == []


def test_learner_catalog_batches_shared_topics_and_preserves_publication_rules(db_factory):
    with db_factory() as db:
        path = _orphan_published_path(db)
        another = m.CertificationPath(id="another-path", slug="another-path", provider_id="azure",
            name="Another course", level="Beginner", description="Shared topic", estimated_hours=2, position=1)
        category = m.CredentialCategory(provider_id="azure", area="Cloud", level="Beginner", position=0)
        db.add_all([another, category])
        db.flush()
        credential = m.Credential(category_id=category.id, code="TEST-100", name="Sample credential", position=0)
        db.add(credential)
        db.flush()
        topic = db.get(m.Topic, "unlinked-topic")
        topic.content_html = "<p>Published lesson content.</p>"
        db.add_all([
            m.PathCredential(path_id=path.id, credential_id=credential.id),
            m.PathCredential(path_id=another.id, credential_id=credential.id),
            m.PathTopic(path_id=another.id, topic_id=topic.id, position=0, is_required=False),
            m.TopicTerm(topic_id=topic.id, position=1, term="Second"),
            m.TopicTerm(topic_id=topic.id, position=0, term="First"),
            m.BlogPost(topic_id=topic.id, slug="draft-note", title="Draft", status="draft", summary="", body="Private draft"),
            m.CertificationAsset(certification_path_id=another.id, asset_type="cover", storage_provider="local",
                storage_key="test-cover.png", mime_type="image/png", alt_text="Cover"),
        ])
        db.commit()

        statements = []

        def count_sql(conn, cursor, statement, parameters, context, executemany):
            statements.append(statement)

        engine = db.get_bind()
        event.listen(engine, "before_cursor_execute", count_sql)
        try:
            first, second = learning_catalog(db=db)["paths"]
            count_full = len(statements)
            compact = learning_catalog(db=db, include_content=False)
        finally:
            event.remove(engine, "before_cursor_execute", count_sql)

        assert count_full == 8 and len(statements) - count_full == 5
        assert first["topics"][0]["content_html"] == "<p>Published lesson content.</p>"
        assert second["topics"][0]["terms"] == ["First", "Second"]
        assert second["topics"][0]["published_blogs"] == []
        assert first["topics"][0]["is_required"] is True and second["topics"][0]["is_required"] is False
        assert first["credentials"][0]["exam_code"] == "TEST-100"
        assert first["assets"] == [] and second["assets"][0]["alt_text"] == "Cover"
        assert compact["paths"][1]["topics"][0]["is_required"] is False
        assert "content_html" not in compact["paths"][0]["topics"][0]
        assert get_topic("unlinked-topic", db)["content_html"] == "<p>Published lesson content.</p>"


def test_admin_path_listing_keeps_orphaned_database_content_visible(db_factory):
    with db_factory() as db:
        path = _orphan_published_path(db)

        result = list_admin_paths(db)

        assert len(result) == 1
        assert result[0]["id"] == path.id
        assert result[0]["credentials"] == []
        assert result[0]["topics"][0]["id"] == "unlinked-topic"
