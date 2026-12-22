"""Rebuild the two StarSpace materials in Content/Materials.

Packaged builds cannot compile a material graph, so the graphs are saved as assets.
Run through UnrealEditor-Cmd; scripts/unreal/make-materials.sh has the full command.
"""
import unreal

FOLDER = "/Game/Materials"
EDIT = unreal.MaterialEditingLibrary
ASSETS = unreal.EditorAssetLibrary


def new_material(name):
    path = f"{FOLDER}/{name}"
    if ASSETS.does_asset_exist(path) and not ASSETS.delete_asset(path):
        raise RuntimeError(f"Could not replace {path}")
    material = unreal.AssetToolsHelpers.get_asset_tools().create_asset(
        name, FOLDER, unreal.Material, unreal.MaterialFactoryNew()
    )
    if not material:
        raise RuntimeError(f"Could not create {path}")
    # Unlit, opaque and two-sided: the picture must reach the screen unchanged.
    material.set_editor_property("shading_model", unreal.MaterialShadingModel.MSM_UNLIT)
    material.set_editor_property("blend_mode", unreal.BlendMode.BLEND_OPAQUE)
    material.set_editor_property("two_sided", True)
    colors = EDIT.create_material_expression(material, unreal.MaterialExpressionVertexColor, -500, 200)
    return path, material, colors


def finish(path, material, source):
    if not EDIT.connect_material_property(source, "", unreal.MaterialProperty.MP_EMISSIVE_COLOR):
        raise RuntimeError(f"Could not connect the emissive color of {path}")
    EDIT.recompile_material(material)
    if not ASSETS.save_asset(path, only_if_is_dirty=False):
        raise RuntimeError(f"Could not save {path}")
    unreal.log(f"STAR_MATERIAL_SAVED {path}")


# Building walls: Emissive = Media.RGB * VertexColor.RGB
path, material, colors = new_material("M_StarProjection")
sample = EDIT.create_material_expression(material, unreal.MaterialExpressionTextureSampleParameter2D, -500, -100)
sample.set_editor_property("parameter_name", "Media")
sample.set_editor_property("texture", unreal.load_asset("/Engine/EngineResources/Black"))
sample.set_editor_property("sampler_source", unreal.SamplerSourceMode.SSM_CLAMP_WORLD_GROUP_SETTINGS)
sample.set_editor_property("sampler_type", unreal.MaterialSamplerType.SAMPLERTYPE_COLOR)
product = EDIT.create_material_expression(material, unreal.MaterialExpressionMultiply, -200, 0)
for source, pin in ((sample, "A"), (colors, "B")):
    if not EDIT.connect_material_expressions(source, "", product, pin):
        raise RuntimeError(f"Could not connect input {pin}")
finish(path, material, product)

# Everything else: Emissive = VertexColor.RGB
path, material, colors = new_material("M_StarSurroundings")
finish(path, material, colors)
